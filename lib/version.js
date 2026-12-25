// 上游 pstack 版本检查：semver 解析/比较与可注入 fetch 的结构化版本检查。
// 只在被调用时发起网络请求；默认使用全局 fetch，单元测试可注入假 fetch。

import { PINNED_UPSTREAM, UPSTREAM_VERSION_URL } from './upstream.js';

const SEMVER_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** 严格解析 semver 文本；不合法时返回 null。 */
export function parseSemver(text) {
  if (typeof text !== 'string') return null;
  const match = SEMVER_PATTERN.exec(text);
  if (match === null) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  };
}

function asParsedVersion(value) {
  if (typeof value === 'string') return parseSemver(value);
  if (value !== null && typeof value === 'object' && typeof value.major === 'number' && typeof value.minor === 'number' && typeof value.patch === 'number') {
    return {
      major: value.major,
      minor: value.minor,
      patch: value.patch,
      prerelease: Array.isArray(value.prerelease) ? value.prerelease.map(String) : [],
    };
  }
  return null;
}

function comparePrereleaseIdentifier(left, right) {
  const leftText = String(left);
  const rightText = String(right);
  const leftNumeric = /^\d+$/.test(leftText);
  const rightNumeric = /^\d+$/.test(rightText);
  if (leftNumeric && rightNumeric) {
    const leftValue = Number(leftText);
    const rightValue = Number(rightText);
    if (leftValue === rightValue) return 0;
    return leftValue < rightValue ? -1 : 1;
  }
  if (leftNumeric) return -1;
  if (rightNumeric) return 1;
  if (leftText === rightText) return 0;
  return leftText < rightText ? -1 : 1;
}

/** 按 semver 规则比较两个版本（接受版本字符串或 parseSemver 结果），返回 -1/0/1。 */
export function compareSemver(a, b) {
  const left = asParsedVersion(a);
  const right = asParsedVersion(b);
  if (!left || !right) throw new TypeError('compareSemver 需要合法的 semver 版本');
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
  }
  const leftPre = left.prerelease;
  const rightPre = right.prerelease;
  if (leftPre.length === 0 && rightPre.length === 0) return 0;
  if (leftPre.length === 0) return 1;
  if (rightPre.length === 0) return -1;
  const length = Math.max(leftPre.length, rightPre.length);
  for (let index = 0; index < length; index += 1) {
    if (index >= leftPre.length) return -1;
    if (index >= rightPre.length) return 1;
    const result = comparePrereleaseIdentifier(leftPre[index], rightPre[index]);
    if (result !== 0) return result;
  }
  return 0;
}

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 检查上游 pstack 版本；任何异常、非 2xx、非法 JSON/版本或超时都返回结构化错误，不抛出。
 */
export async function checkUpstreamVersion({
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
  url = UPSTREAM_VERSION_URL,
  current = PINNED_UPSTREAM,
  now = () => Date.now(),
} = {}) {
  void now;
  const base = {
    currentVersion: current?.version,
    currentCommit: current?.commit,
    sourceUrl: url,
    upstreamUrl: current?.source,
  };
  const fail = (error) => ({
    ok: false,
    error: describeError(error),
    ...base,
  });
  if (typeof fetchImpl !== 'function') return fail(new Error('版本检查失败：fetch 实现不可用'));
  let timer;
  let controller;
  try {
    controller = new AbortController();
    const timeoutError = new Error(`版本检查超时（timeout after ${timeoutMs} ms）`);
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(timeoutError);
        try {
          controller.abort();
        } catch {
          // 中止信号监听器抛错不影响超时结果。
        }
      }, timeoutMs);
    });
    const fetchPromise = Promise.resolve().then(() =>
      fetchImpl(url, { headers: { accept: 'application/json' }, signal: controller.signal }),
    );
    const response = await Promise.race([fetchPromise, timeoutPromise]);
    const status = response?.status;
    const statusOk = typeof status === 'number' ? status >= 200 && status <= 299 : response?.ok === true;
    if (!response || !statusOk) {
      const label = typeof status === 'number' ? `HTTP ${status}` : '非 2xx 响应';
      return fail(new Error(`版本检查失败：上游返回 ${label}`));
    }
    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      return fail(new Error(`版本检查失败：上游响应不是合法 JSON（${describeError(error)}）`));
    }
    const latestRaw = payload?.version;
    if (typeof latestRaw !== 'string') {
      return fail(new Error('版本检查失败：上游响应缺少字符串字段 version'));
    }
    const latest = parseSemver(latestRaw);
    if (!latest) return fail(new Error(`版本检查失败：上游版本号不合法：${latestRaw}`));
    const currentParsed = parseSemver(current?.version);
    if (!currentParsed) return fail(new Error(`版本检查失败：当前版本号不合法：${String(current?.version)}`));
    return {
      ok: true,
      ...base,
      latestVersion: latestRaw,
      updateAvailable: compareSemver(latest, currentParsed) > 0,
    };
  } catch (error) {
    return fail(error);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
