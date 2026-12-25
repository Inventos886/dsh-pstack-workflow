import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  SETTINGS_PATH,
  SESSION_PATH,
  VERSION_PATH,
  isLoopbackRequest,
  createRoutes,
} from '../lib/routes.js';

class FakeRequest extends EventEmitter {
  /** @param {{ method?: string, url?: string, headers?: Record<string, string>, remoteAddress?: string, body?: any }} [options] */
  constructor({ method = 'GET', url = '/', headers = {}, remoteAddress = '127.0.0.1', body } = {}) {
    super();
    this.method = method;
    this.url = url;
    this.headers = { host: '127.0.0.1:3080', ...headers };
    this.socket = { remoteAddress };
    this.chunks = body === undefined ? [] : (Array.isArray(body) ? body : [body]);
    this.paused = false;
    this.destroyed = false;
  }
  start() {
    setImmediate(() => {
      for (const chunk of this.chunks) {
        this.emit('data', Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
      }
      this.emit('end');
    });
    return this;
  }
  pause() {
    this.paused = true;
  }
  destroy() {
    this.destroyed = true;
  }
}

class FakeResponse extends EventEmitter {
  constructor() {
    super();
    this.statusCode = null;
    this.headers = {};
    this.headersSent = false;
    this.body = '';
    this.finished = false;
  }
  writeHead(status, headers) {
    this.statusCode = status;
    this.headers = headers ?? {};
    this.headersSent = true;
  }
  end(body) {
    this.body = body === undefined ? '' : String(body);
    this.finished = true;
    this.emit('finish');
  }
  json() {
    return JSON.parse(this.body);
  }
}

/** @param {{ method?: string, url?: string, headers?: Record<string, string>, remoteAddress?: string, body?: any }} [options] */
async function invoke(route, options = {}) {
  const req = new FakeRequest(options);
  const res = new FakeResponse();
  req.start();
  await route.handler(req, res);
  return { req, res };
}

function makeRoutes(overrides = {}) {
  const calls = { get: 0, update: [], sessionStatus: [], setSessionWorkflow: [], versionCheck: 0 };
  const defaultSettings = { potetoDefault: false, gateMode: 'follow' };
  const settingsStore = {
    get() {
      calls.get += 1;
      return overrides.settings ?? defaultSettings;
    },
    async update(patch) {
      calls.update.push(patch);
      if (overrides.updateError) throw overrides.updateError;
      return overrides.updated ?? { ...defaultSettings, ...patch };
    },
  };
  const routes = createRoutes({
    settingsStore,
    sessionStatus: async (id) => {
      calls.sessionStatus.push(id);
      if (overrides.sessionStatusError) throw overrides.sessionStatusError;
      return overrides.sessionStatus === undefined ? { sessionId: id, workflowEnabled: true, gateMode: 'follow', active: true, playbook: null, skillLoaded: false } : overrides.sessionStatus;
    },
    setSessionWorkflow: async (id, enabled) => {
      calls.setSessionWorkflow.push({ id, enabled });
      if (overrides.setSessionWorkflowError) throw overrides.setSessionWorkflowError;
      return overrides.setSessionWorkflow === undefined ? { sessionId: id, workflowEnabled: enabled, gateMode: 'follow', active: enabled, playbook: null, skillLoaded: false } : overrides.setSessionWorkflow;
    },
    versionCheck: async () => {
      calls.versionCheck += 1;
      if (overrides.versionCheckError) throw overrides.versionCheckError;
      return overrides.versionResult === undefined ? { ok: true, latestVersion: '0.15.51', updateAvailable: false } : overrides.versionResult;
    },
  });
  return { routes, calls };
}

function routeAt(routes, targetPath) {
  const route = routes.find((item) => item.path === targetPath);
  assert.ok(route, `缺少路由 ${targetPath}`);
  return route;
}

function assertJsonResponse(res, status) {
  assert.equal(res.statusCode, status);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(res.headers['referrer-policy'], 'no-referrer');
  assert.equal(res.headers['content-length'], String(Buffer.byteLength(res.body, 'utf8')));
  assert.doesNotThrow(() => JSON.parse(res.body));
}

function loopback(overrides = {}, remoteAddress = '127.0.0.1') {
  return { socket: { remoteAddress }, headers: { host: '127.0.0.1:3080', ...overrides } };
}

test('isLoopbackRequest 接受本机回环地址与合法 Host/Origin 组合', () => {
  assert.equal(isLoopbackRequest(loopback()), true);
  assert.equal(isLoopbackRequest(loopback({ host: '127.0.0.1' })), true);
  assert.equal(isLoopbackRequest(loopback({ host: 'localhost:3080' })), true);
  assert.equal(isLoopbackRequest(loopback({ host: 'localhost' })), true);
  assert.equal(isLoopbackRequest(loopback({ host: '[::1]:3080' }, '::1')), true);
  assert.equal(isLoopbackRequest(loopback({ host: '127.0.0.1:3080' }, '::ffff:127.0.0.1')), true);
  assert.equal(isLoopbackRequest(loopback({ origin: 'http://127.0.0.1:3080' })), true);
  assert.equal(isLoopbackRequest(loopback({ host: 'localhost:3080', origin: 'http://localhost:3080' })), true);
  assert.equal(isLoopbackRequest(loopback({ 'sec-fetch-site': 'same-origin' })), true);
  assert.equal(isLoopbackRequest(loopback({ 'sec-fetch-site': 'none' })), true);
});

test('isLoopbackRequest 拒绝非本地地址、主机名不匹配、跨站标记与 Origin 不匹配', () => {
  assert.equal(isLoopbackRequest(loopback({}, '10.0.0.9')), false);
  assert.equal(isLoopbackRequest(loopback({}, '192.168.1.2')), false);
  assert.equal(isLoopbackRequest(loopback({}, '::2')), false);
  assert.equal(isLoopbackRequest({ headers: { host: '127.0.0.1:3080' } }), false);
  assert.equal(isLoopbackRequest({ socket: {}, headers: { host: '127.0.0.1:3080' } }), false);
  assert.equal(isLoopbackRequest(loopback({ host: 'evil.example:3080' })), false);
  assert.equal(isLoopbackRequest(loopback({ host: '127.0.0.1.evil.example' })), false);
  assert.equal(isLoopbackRequest(loopback({ host: '' })), false);
  assert.equal(isLoopbackRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: {} }), false);
  assert.equal(isLoopbackRequest(loopback({ host: 'user@127.0.0.1:3080' })), false);
  assert.equal(isLoopbackRequest(loopback({ host: '127.0.0.1:3080/evil' })), false);
  assert.equal(isLoopbackRequest(loopback({ 'sec-fetch-site': 'cross-site' })), false);
  assert.equal(isLoopbackRequest(loopback({ origin: 'http://evil.example' })), false);
  assert.equal(isLoopbackRequest(loopback({ origin: 'not a url' })), false);
  assert.equal(isLoopbackRequest(loopback({ origin: '' })), false);
  assert.equal(isLoopbackRequest(loopback({ host: 'localhost:3080', origin: 'http://localhost:9999' })), false);
  assert.equal(isLoopbackRequest(undefined), false);
});

test('createRoutes 构造三条精确路径路由并导出路径常量', () => {
  assert.equal(SETTINGS_PATH, '/api/pstack-workflow/settings');
  assert.equal(SESSION_PATH, '/api/pstack-workflow/session');
  assert.equal(VERSION_PATH, '/api/pstack-workflow/version-check');
  const { routes } = makeRoutes();
  assert.equal(routes.length, 3);
  assert.deepEqual(routes.map((route) => route.path), [SETTINGS_PATH, SESSION_PATH, VERSION_PATH]);
  for (const route of routes) {
    assert.equal(route.kind, 'exact');
    assert.equal(typeof route.handler, 'function');
  }
});

test('GET settings 返回 200 与当前设置及统一响应头', async () => {
  const { routes, calls } = makeRoutes({ settings: { potetoDefault: true, gateMode: 'on' } });
  const { res } = await invoke(routeAt(routes, SETTINGS_PATH), { method: 'GET' });
  assertJsonResponse(res, 200);
  assert.deepEqual(res.json(), { ok: true, settings: { potetoDefault: true, gateMode: 'on' } });
  assert.equal(calls.get, 1);
  assert.deepEqual(calls.update, []);
});

test('PUT settings 严格校验后更新并返回 200', async () => {
  const { routes, calls } = makeRoutes();
  const { res } = await invoke(routeAt(routes, SETTINGS_PATH), {
    method: 'PUT',
    body: JSON.stringify({ potetoDefault: true, gateMode: 'off' }),
  });
  assertJsonResponse(res, 200);
  assert.deepEqual(calls.update, [{ potetoDefault: true, gateMode: 'off' }]);
  assert.deepEqual(res.json(), { ok: true, settings: { potetoDefault: true, gateMode: 'off' } });
});

test('PUT settings 拒绝非法 body（未知键、缺字段、类型错误、非对象）', async () => {
  const bodies = [
    { gateMode: 'on' },
    { potetoDefault: true },
    { potetoDefault: 'yes', gateMode: 'on' },
    { potetoDefault: true, gateMode: 'always' },
    { potetoDefault: true, gateMode: 'on', extra: 1 },
    [1, 2],
    null,
    'text',
    42,
  ];
  for (const body of bodies) {
    const { routes, calls } = makeRoutes();
    const { res } = await invoke(routeAt(routes, SETTINGS_PATH), { method: 'PUT', body: JSON.stringify(body) });
    assertJsonResponse(res, 400);
    const parsed = res.json();
    assert.equal(parsed.ok, false);
    assert.equal(typeof parsed.error, 'string');
    assert.ok(parsed.error.length > 0);
    assert.deepEqual(calls.update, []);
  }
});

test('PUT settings 拒绝非 JSON 与空 body', async () => {
  const { routes } = makeRoutes();
  const badJson = await invoke(routeAt(routes, SETTINGS_PATH), { method: 'PUT', body: '{ not json' });
  assertJsonResponse(badJson.res, 400);
  assert.ok(badJson.res.json().error.includes('不是合法 JSON'));
  const empty = await invoke(routeAt(routes, SETTINGS_PATH), { method: 'PUT', body: '' });
  assertJsonResponse(empty.res, 400);
  assert.ok(empty.res.json().error.includes('请求体为空'));
});

test('PUT settings 拒绝超过 64 KiB 的 body 并销毁剩余读取', async () => {
  const { routes, calls } = makeRoutes();
  const oversized = 'x'.repeat(64 * 1024 + 10);
  const { req, res } = await invoke(routeAt(routes, SETTINGS_PATH), { method: 'PUT', body: oversized });
  assertJsonResponse(res, 413);
  const parsed = res.json();
  assert.equal(parsed.ok, false);
  assert.ok(parsed.error.includes('64 KiB'));
  assert.equal(req.paused, true);
  assert.equal(req.destroyed, true);
  assert.deepEqual(calls.update, []);
});

test('PUT settings 更新抛错返回 500 结构化错误', async () => {
  const { routes } = makeRoutes({ updateError: new Error('disk full') });
  const { res } = await invoke(routeAt(routes, SETTINGS_PATH), {
    method: 'PUT',
    body: JSON.stringify({ potetoDefault: false, gateMode: 'follow' }),
  });
  assertJsonResponse(res, 500);
  assert.deepEqual(res.json(), { ok: false, error: 'disk full' });
});

test('settings 路由拒绝未允许方法（405）与非 loopback 请求（403）', async () => {
  const { routes, calls } = makeRoutes();
  const post = await invoke(routeAt(routes, SETTINGS_PATH), { method: 'POST', body: '{}' });
  assertJsonResponse(post.res, 405);
  assert.equal(post.res.headers.allow, 'GET, PUT');
  assert.deepEqual(post.res.json(), { ok: false, error: 'method not allowed' });
  const remote = await invoke(routeAt(routes, SETTINGS_PATH), { method: 'GET', remoteAddress: '10.0.0.9' });
  assertJsonResponse(remote.res, 403);
  assert.deepEqual(remote.res.json(), { ok: false, code: 'forbidden' });
  const crossSite = await invoke(routeAt(routes, SETTINGS_PATH), { method: 'PUT', headers: { origin: 'http://evil.example' }, body: '{}' });
  assertJsonResponse(crossSite.res, 403);
  assert.deepEqual(crossSite.res.json(), { ok: false, code: 'forbidden' });
  assert.equal(calls.get, 0);
  assert.deepEqual(calls.update, []);
});

test('GET session 返回会话状态并传递解码后的 id', async () => {
  const status = { sessionId: 's1', workflowEnabled: true, gateMode: 'follow', active: true, playbook: null, skillLoaded: false };
  const { routes, calls } = makeRoutes({ sessionStatus: status });
  const { res } = await invoke(routeAt(routes, SESSION_PATH), { method: 'GET', url: `${SESSION_PATH}?id=s1` });
  assertJsonResponse(res, 200);
  assert.deepEqual(res.json(), { ok: true, status });
  assert.deepEqual(calls.sessionStatus, ['s1']);
  const encoded = await invoke(routeAt(routes, SESSION_PATH), { method: 'GET', url: `${SESSION_PATH}?id=a%20b` });
  assert.deepEqual(encoded.res.json().status, status);
  assert.deepEqual(calls.sessionStatus, ['s1', 'a b']);
});

test('GET session 缺少 id 返回 400，未知会话返回 404，读取抛错返回 500', async () => {
  const missing = await invoke(routeAt(makeRoutes().routes, SESSION_PATH), { method: 'GET', url: SESSION_PATH });
  assertJsonResponse(missing.res, 400);
  assert.ok(missing.res.json().error.includes('会话 id'));
  const empty = await invoke(routeAt(makeRoutes().routes, SESSION_PATH), { method: 'GET', url: `${SESSION_PATH}?id=` });
  assertJsonResponse(empty.res, 400);
  const unknown = await invoke(routeAt(makeRoutes({ sessionStatus: null }).routes, SESSION_PATH), { method: 'GET', url: `${SESSION_PATH}?id=ghost` });
  assertJsonResponse(unknown.res, 404);
  assert.deepEqual(unknown.res.json(), { ok: false, error: '未知会话' });
  const undefinedStatus = await invoke(routeAt(makeRoutes({ sessionStatus: undefined }).routes, SESSION_PATH), { method: 'GET', url: `${SESSION_PATH}?id=ghost` });
  assertJsonResponse(undefinedStatus.res, 200);
  const failing = makeRoutes({ sessionStatusError: new Error('store unavailable') });
  const failed = await invoke(routeAt(failing.routes, SESSION_PATH), { method: 'GET', url: `${SESSION_PATH}?id=s1` });
  assertJsonResponse(failed.res, 500);
  assert.deepEqual(failed.res.json(), { ok: false, error: 'store unavailable' });
  const missingId = await invoke(routeAt(failing.routes, SESSION_PATH), { method: 'GET', url: SESSION_PATH });
  assertJsonResponse(missingId.res, 400);
  assert.deepEqual(failing.calls.sessionStatus, ['s1']);
});

test('PUT session 校验 body 并调用 setSessionWorkflow 返回状态', async () => {
  const cases = [
    { id: 's1', enabled: true },
    { id: 's2', enabled: false },
  ];
  for (const payload of cases) {
    const { routes, calls } = makeRoutes();
    const { res } = await invoke(routeAt(routes, SESSION_PATH), { method: 'PUT', body: JSON.stringify(payload) });
    assertJsonResponse(res, 200);
    assert.deepEqual(calls.setSessionWorkflow, [payload]);
    assert.equal(res.json().ok, true);
    assert.equal(res.json().status.sessionId, payload.id);
    assert.equal(res.json().status.workflowEnabled, payload.enabled);
  }
});

test('PUT session 拒绝非法 body，未知会话返回 404，写入抛错返回 500', async () => {
  const invalidBodies = [
    { enabled: true },
    { id: '', enabled: true },
    { id: 42, enabled: true },
    { id: 's1' },
    { id: 's1', enabled: 'true' },
    { id: 's1', enabled: 1 },
    [1, 2],
    'text',
  ];
  for (const body of invalidBodies) {
    const { routes, calls } = makeRoutes();
    const { res } = await invoke(routeAt(routes, SESSION_PATH), { method: 'PUT', body: JSON.stringify(body) });
    assertJsonResponse(res, 400);
    assert.equal(res.json().ok, false);
    assert.deepEqual(calls.setSessionWorkflow, []);
  }
  const badJson = await invoke(routeAt(makeRoutes().routes, SESSION_PATH), { method: 'PUT', body: '{bad' });
  assertJsonResponse(badJson.res, 400);
  assert.ok(badJson.res.json().error.includes('不是合法 JSON'));
  const unknown = await invoke(routeAt(makeRoutes({ setSessionWorkflow: null }).routes, SESSION_PATH), { method: 'PUT', body: JSON.stringify({ id: 'ghost', enabled: true }) });
  assertJsonResponse(unknown.res, 404);
  const failing = makeRoutes({ setSessionWorkflowError: new Error('write failed') });
  const failed = await invoke(routeAt(failing.routes, SESSION_PATH), { method: 'PUT', body: JSON.stringify({ id: 's1', enabled: true }) });
  assertJsonResponse(failed.res, 500);
  assert.deepEqual(failed.res.json(), { ok: false, error: 'write failed' });
});

test('session 路由拒绝未允许方法与跨站请求', async () => {
  const { routes, calls } = makeRoutes();
  const del = await invoke(routeAt(routes, SESSION_PATH), { method: 'DELETE', url: `${SESSION_PATH}?id=s1` });
  assertJsonResponse(del.res, 405);
  assert.equal(del.res.headers.allow, 'GET, PUT');
  const remote = await invoke(routeAt(routes, SESSION_PATH), { method: 'GET', url: `${SESSION_PATH}?id=s1`, remoteAddress: '10.0.0.9' });
  assertJsonResponse(remote.res, 403);
  assert.deepEqual(remote.res.json(), { ok: false, code: 'forbidden' });
  assert.deepEqual(calls.sessionStatus, []);
  assert.deepEqual(calls.setSessionWorkflow, []);
});

test('GET version-check 转发 checker 的成功与结构化错误结果', async () => {
  const success = { ok: true, currentVersion: '0.15.51', latestVersion: '0.16.0', updateAvailable: true };
  const okRoute = makeRoutes({ versionResult: success });
  const okResponse = await invoke(routeAt(okRoute.routes, VERSION_PATH), { method: 'GET' });
  assertJsonResponse(okResponse.res, 200);
  assert.deepEqual(okResponse.res.json(), success);
  assert.equal(okRoute.calls.versionCheck, 1);
  const failure = { ok: false, error: 'network down', currentVersion: '0.15.51' };
  const failRoute = makeRoutes({ versionResult: failure });
  const failResponse = await invoke(routeAt(failRoute.routes, VERSION_PATH), { method: 'GET' });
  assertJsonResponse(failResponse.res, 200);
  assert.deepEqual(failResponse.res.json(), failure);
  const emptyRoute = makeRoutes({ versionResult: null });
  const emptyResponse = await invoke(routeAt(emptyRoute.routes, VERSION_PATH), { method: 'GET' });
  assertJsonResponse(emptyResponse.res, 200);
  assert.deepEqual(emptyResponse.res.json(), { ok: false, error: '版本检查返回空结果' });
});

test('version-check 路由处理 checker 抛错、405 与 403', async () => {
  const throwing = makeRoutes({ versionCheckError: new Error('checker failed') });
  const failed = await invoke(routeAt(throwing.routes, VERSION_PATH), { method: 'GET' });
  assertJsonResponse(failed.res, 500);
  assert.deepEqual(failed.res.json(), { ok: false, error: 'checker failed' });
  const post = await invoke(routeAt(makeRoutes().routes, VERSION_PATH), { method: 'POST', body: '{}' });
  assertJsonResponse(post.res, 405);
  assert.equal(post.res.headers.allow, 'GET');
  const remote = await invoke(routeAt(makeRoutes().routes, VERSION_PATH), { method: 'GET', remoteAddress: '10.0.0.9' });
  assertJsonResponse(remote.res, 403);
  assert.deepEqual(remote.res.json(), { ok: false, code: 'forbidden' });
});
