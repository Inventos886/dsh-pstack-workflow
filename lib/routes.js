// 设置 HTTP API：/api/pstack-workflow/* 路由构造、loopback 栅栏与 JSON 读写。
// 每个 handler 自行检查 method 与栅栏；响应统一 application/json; charset=utf-8 与 referrer-policy: no-referrer。

import { parseSettings } from './settings.js';

export const SETTINGS_PATH = '/api/pstack-workflow/settings';
export const SESSION_PATH = '/api/pstack-workflow/session';
export const VERSION_PATH = '/api/pstack-workflow/version-check';

const BODY_LIMIT = 64 * 1024;
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** 请求是否来自本机回环且同源（Host/Origin/sec-fetch-site 校验）。 */
export function isLoopbackRequest(req) {
  const address = req?.socket?.remoteAddress;
  if (typeof address !== 'string' || !LOOPBACK_ADDRESSES.has(address)) return false;
  const headers = req?.headers ?? {};
  const host = headers.host;
  if (typeof host !== 'string' || host.length === 0 || /[@/?#\x5c\s]/.test(host)) return false;
  if (!URL.canParse(`http://${host}`)) return false;
  const parsedHost = new URL(`http://${host}`);
  if (parsedHost.username !== '' || parsedHost.password !== '' || parsedHost.pathname !== '/') return false;
  if (!LOOPBACK_HOSTNAMES.has(parsedHost.hostname)) return false;
  if (headers['sec-fetch-site'] === 'cross-site') return false;
  const origin = headers.origin;
  if (origin === undefined) return true;
  if (typeof origin !== 'string' || !URL.canParse(origin)) return false;
  return new URL(origin).host === parsedHost.host;
}

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(body.byteLength),
    'referrer-policy': 'no-referrer',
    ...extraHeaders,
  });
  res.end(body);
}

function methodNotAllowed(res, allowed) {
  return sendJson(res, 405, { ok: false, error: 'method not allowed' }, { allow: allowed.join(', ') });
}

function readJsonBody(req, res, limit = BODY_LIMIT) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.byteLength;
      if (size > limit) {
        settle({ ok: false, status: 413, error: '请求体超过 64 KiB 上限' });
        try {
          req.pause?.();
        } catch {
          // 模拟请求可能没有 pause。
        }
        try {
          res?.once?.('finish', () => {
            try {
              req.destroy?.();
            } catch {
              // 销毁剩余读取失败不影响已发送的响应。
            }
          });
        } catch {
          // 模拟响应可能没有 once。
        }
        return;
      }
      chunks.push(bytes);
    });
    req.on('end', () => {
      if (settled) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (text.trim() === '') {
        settle({ ok: false, status: 400, error: '请求体为空' });
        return;
      }
      try {
        settle({ ok: true, value: JSON.parse(text) });
      } catch {
        settle({ ok: false, status: 400, error: '请求体不是合法 JSON' });
      }
    });
    req.on('error', () => settle({ ok: false, status: 400, error: '请求体读取失败' }));
    req.on('aborted', () => settle({ ok: false, status: 400, error: '请求体读取中断' }));
  });
}

function withErrorHandling(inner) {
  return async (req, res) => {
    try {
      await inner(req, res);
    } catch (error) {
      if (res.headersSent) {
        try {
          res.destroy?.();
        } catch {
          // 忽略销毁失败。
        }
        return;
      }
      sendJson(res, 500, { ok: false, error: describeError(error) });
    }
  };
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sessionIdFromUrl(url) {
  if (typeof url !== 'string' || url.length === 0) return null;
  try {
    return new URL(url, 'http://localhost').searchParams.get('id');
  } catch {
    return null;
  }
}

/** 构造三条精确路径路由：设置、会话开关、版本检查。 */
export function createRoutes({ settingsStore, sessionStatus, setSessionWorkflow, versionCheck }) {
  const settingsHandler = withErrorHandling(async (req, res) => {
    const method = req?.method;
    if (method !== 'GET' && method !== 'PUT') return methodNotAllowed(res, ['GET', 'PUT']);
    if (!isLoopbackRequest(req)) return sendJson(res, 403, { ok: false, code: 'forbidden' });
    if (method === 'GET') return sendJson(res, 200, { ok: true, settings: settingsStore.get() });
    const body = await readJsonBody(req, res);
    if (!body.ok) return sendJson(res, body.status, { ok: false, error: body.error });
    let parsed;
    try {
      parsed = parseSettings(body.value, { strict: true });
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: describeError(error) });
    }
    try {
      const updated = await settingsStore.update(parsed);
      const settings = updated && typeof updated === 'object' ? updated : settingsStore.get();
      return sendJson(res, 200, { ok: true, settings });
    } catch (error) {
      return sendJson(res, 500, { ok: false, error: describeError(error) });
    }
  });
  const sessionHandler = withErrorHandling(async (req, res) => {
    const method = req?.method;
    if (method !== 'GET' && method !== 'PUT') return methodNotAllowed(res, ['GET', 'PUT']);
    if (!isLoopbackRequest(req)) return sendJson(res, 403, { ok: false, code: 'forbidden' });
    if (method === 'GET') {
      const id = sessionIdFromUrl(req.url);
      if (typeof id !== 'string' || id.length === 0) {
        return sendJson(res, 400, { ok: false, error: '缺少会话 id 查询参数' });
      }
      const status = await sessionStatus(id);
      if (status === null || status === undefined) {
        return sendJson(res, 404, { ok: false, error: '未知会话' });
      }
      return sendJson(res, 200, { ok: true, status });
    }
    const body = await readJsonBody(req, res);
    if (!body.ok) return sendJson(res, body.status, { ok: false, error: body.error });
    if (!isObject(body.value)) {
      return sendJson(res, 400, { ok: false, error: '请求体必须是 JSON 对象' });
    }
    const { id, enabled } = body.value;
    if (typeof id !== 'string' || id.length === 0) {
      return sendJson(res, 400, { ok: false, error: '会话 id 必须是非空字符串' });
    }
    if (typeof enabled !== 'boolean') {
      return sendJson(res, 400, { ok: false, error: 'enabled 必须是布尔值' });
    }
    const status = await setSessionWorkflow(id, enabled);
    if (status === null || status === undefined) {
      return sendJson(res, 404, { ok: false, error: '未知会话' });
    }
    return sendJson(res, 200, { ok: true, status });
  });
  const versionHandler = withErrorHandling(async (req, res) => {
    if (req?.method !== 'GET') return methodNotAllowed(res, ['GET']);
    if (!isLoopbackRequest(req)) return sendJson(res, 403, { ok: false, code: 'forbidden' });
    const result = await versionCheck();
    if (result && typeof result === 'object') return sendJson(res, 200, result);
    return sendJson(res, 200, { ok: false, error: '版本检查返回空结果' });
  });
  return [
    { kind: 'exact', path: SETTINGS_PATH, handler: settingsHandler },
    { kind: 'exact', path: SESSION_PATH, handler: sessionHandler },
    { kind: 'exact', path: VERSION_PATH, handler: versionHandler },
  ];
}
