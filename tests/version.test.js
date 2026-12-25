import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSemver, compareSemver, checkUpstreamVersion } from '../lib/version.js';

/** @param {number} status @param {any} payload */
function jsonResponse(status, payload) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() {
      return payload;
    },
  };
}

const CURRENT = {
  version: '0.15.51',
  commit: 'aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb',
  source: 'https://github.com/backnotprop/pstack',
};
const TEST_URL = 'https://example.invalid/pstack/plugin.json';

/**
 * Call checkUpstreamVersion with loosely typed test options (fake fetch/current).
 * @param {Record<string, any>} [options]
 * @returns {Promise<any>}
 */
function runCheck(options = {}) {
  return checkUpstreamVersion(/** @type {any} */ (options));
}

test('parseSemver 解析合法版本（含预发布与构建元数据）', () => {
  assert.deepEqual(parseSemver('0.15.51'), { major: 0, minor: 15, patch: 51, prerelease: [] });
  assert.deepEqual(parseSemver('1.2.3'), { major: 1, minor: 2, patch: 3, prerelease: [] });
  assert.deepEqual(parseSemver('10.20.30'), { major: 10, minor: 20, patch: 30, prerelease: [] });
  assert.deepEqual(parseSemver('1.2.3-beta.1'), { major: 1, minor: 2, patch: 3, prerelease: ['beta', '1'] });
  assert.deepEqual(parseSemver('1.2.3-rc.1'), { major: 1, minor: 2, patch: 3, prerelease: ['rc', '1'] });
  assert.deepEqual(parseSemver('1.2.3-alpha'), { major: 1, minor: 2, patch: 3, prerelease: ['alpha'] });
  assert.deepEqual(parseSemver('1.2.3+build.7'), { major: 1, minor: 2, patch: 3, prerelease: [] });
  assert.deepEqual(parseSemver('1.2.3-rc.1+build.7'), { major: 1, minor: 2, patch: 3, prerelease: ['rc', '1'] });
});

test('parseSemver 对非法版本返回 null', () => {
  const invalid = [
    '',
    '1',
    '1.2',
    '1.2.3.4',
    'v1.2.3',
    'V1.2.3',
    '1.2.x',
    '1.2.3-',
    '1.2.3+',
    '1.2.3 beta',
    ' 1.2.3',
    '1.2.3 ',
    '1.2.3-beta!',
    'latest',
    null,
    undefined,
    123,
    {},
    [],
    true,
  ];
  for (const value of invalid) {
    assert.equal(parseSemver(value), null, `应判为非法：${JSON.stringify(value)}`);
  }
});

test('compareSemver 比较主版本、次版本与修订号', () => {
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('2.0.0', '1.9.9'), 1);
  assert.equal(compareSemver('1.9.9', '2.0.0'), -1);
  assert.equal(compareSemver('1.2.0', '1.1.9'), 1);
  assert.equal(compareSemver('1.1.9', '1.2.0'), -1);
  assert.equal(compareSemver('1.0.1', '1.0.0'), 1);
  assert.equal(compareSemver('1.0.0', '1.0.1'), -1);
  assert.equal(compareSemver('0.15.52', '0.15.51'), 1);
});

test('compareSemver 预发布与正式版的全序', () => {
  const ordered = [
    '1.0.0-alpha',
    '1.0.0-alpha.1',
    '1.0.0-alpha.beta',
    '1.0.0-beta',
    '1.0.0-beta.2',
    '1.0.0-beta.11',
    '1.0.0-rc.1',
    '1.0.0',
  ];
  for (let left = 0; left < ordered.length; left += 1) {
    assert.equal(compareSemver(ordered[left], ordered[left]), 0);
    for (let right = left + 1; right < ordered.length; right += 1) {
      assert.equal(compareSemver(ordered[left], ordered[right]), -1, `${ordered[left]} < ${ordered[right]}`);
      assert.equal(compareSemver(ordered[right], ordered[left]), 1, `${ordered[right]} > ${ordered[left]}`);
    }
  }
});

test('compareSemver 预发布分段规则：数字段、字母段、较长者与构建元数据', () => {
  assert.equal(compareSemver('1.0.0-1', '1.0.0-alpha'), -1);
  assert.equal(compareSemver('1.0.0-alpha', '1.0.0-1'), 1);
  assert.equal(compareSemver('1.0.0-2', '1.0.0-10'), -1);
  assert.equal(compareSemver('1.0.0-alpha', '1.0.0-beta'), -1);
  assert.equal(compareSemver('1.0.0-alpha', '1.0.0-alpha.1'), -1);
  assert.equal(compareSemver('1.0.0-alpha.1', '1.0.0-alpha'), 1);
  assert.equal(compareSemver('1.0.0-alpha.beta', '1.0.0-alpha.1'), 1);
  assert.equal(compareSemver('1.0.0+build.1', '1.0.0+build.2'), 0);
  assert.equal(compareSemver('1.2.3-rc.1+b1', '1.2.3-rc.1+b2'), 0);
});

test('compareSemver 接受 parseSemver 结果并拒绝非法输入', () => {
  assert.equal(compareSemver(parseSemver('1.2.3'), parseSemver('1.2.4')), -1);
  assert.equal(compareSemver('1.2.3', parseSemver('1.2.3')), 0);
  assert.equal(compareSemver(parseSemver('2.0.0'), '1.9.9'), 1);
  assert.throws(() => compareSemver('nope', '1.0.0'), /合法的 semver 版本/);
  assert.throws(() => compareSemver('1.0.0', null), /合法的 semver 版本/);
  assert.throws(() => compareSemver(undefined, '1.0.0'), /合法的 semver 版本/);
});

test('checkUpstreamVersion 成功且无更新时返回结构化结果并传入请求参数', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse(200, { version: '0.15.51' });
  };
  const result = await runCheck({ fetchImpl, url: TEST_URL, current: CURRENT, timeoutMs: 1000 });
  assert.deepEqual(result, {
    ok: true,
    currentVersion: '0.15.51',
    currentCommit: CURRENT.commit,
    latestVersion: '0.15.51',
    updateAvailable: false,
    sourceUrl: TEST_URL,
    upstreamUrl: CURRENT.source,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, TEST_URL);
  assert.deepEqual(calls[0].init.headers, { accept: 'application/json' });
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.equal(calls[0].init.signal.aborted, false);
});

test('checkUpstreamVersion 检测到更新版本与预发布版本', async () => {
  const newer = await runCheck({
    fetchImpl: async () => jsonResponse(200, { version: '0.16.0' }),
    url: TEST_URL,
    current: CURRENT,
  });
  assert.equal(newer.ok, true);
  assert.equal(newer.latestVersion, '0.16.0');
  assert.equal(newer.updateAvailable, true);
  const prerelease = await runCheck({
    fetchImpl: async () => jsonResponse(200, { version: '0.15.51-rc.1' }),
    url: TEST_URL,
    current: CURRENT,
  });
  assert.equal(prerelease.ok, true);
  assert.equal(prerelease.updateAvailable, false);
  const same = await runCheck({
    fetchImpl: async () => jsonResponse(200, { version: '0.15.51+build.9' }),
    url: TEST_URL,
    current: CURRENT,
  });
  assert.equal(same.updateAvailable, false);
});

test('checkUpstreamVersion 对非 2xx 响应返回结构化错误', async () => {
  const cases = [
    [jsonResponse(503, { version: '0.16.0' }), 'HTTP 503'],
    [jsonResponse(404, {}), 'HTTP 404'],
    [{ ok: false, status: 500 }, 'HTTP 500'],
    [undefined, '非 2xx 响应'],
    [{ ok: false }, '非 2xx 响应'],
  ];
  for (const [response, expected] of cases) {
    const result = await runCheck({ fetchImpl: async () => response, url: TEST_URL, current: CURRENT });
    assert.equal(result.ok, false);
    assert.ok(result.error.includes(expected), `错误应包含 ${expected}：${result.error}`);
    assert.equal(result.currentVersion, '0.15.51');
    assert.equal(result.currentCommit, CURRENT.commit);
    assert.equal(result.sourceUrl, TEST_URL);
    assert.equal(result.upstreamUrl, CURRENT.source);
  }
});

test('checkUpstreamVersion 对非法 JSON 响应返回结构化错误', async () => {
  const result = await runCheck({
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      async json() {
        throw new SyntaxError('Unexpected token < in JSON');
      },
    }),
    url: TEST_URL,
    current: CURRENT,
  });
  assert.equal(result.ok, false);
  assert.ok(result.error.includes('不是合法 JSON'));
  assert.ok(result.error.includes('Unexpected token < in JSON'));
  assert.equal(result.currentVersion, '0.15.51');
  assert.equal(result.sourceUrl, TEST_URL);
});

test('checkUpstreamVersion 对非法版本号与缺字段 payload 返回结构化错误', async () => {
  for (const payload of [{ version: 'not-semver' }, { version: 'v0.15.51' }, { version: 123 }, { version: null }, {}, null]) {
    const result = await runCheck({
      fetchImpl: async () => jsonResponse(200, payload),
      url: TEST_URL,
      current: CURRENT,
    });
    assert.equal(result.ok, false);
    assert.equal(typeof result.error, 'string');
    assert.ok(result.error.length > 0);
    assert.equal(result.currentVersion, '0.15.51');
    assert.equal(result.sourceUrl, TEST_URL);
  }
  const badCurrent = await runCheck({
    fetchImpl: async () => jsonResponse(200, { version: '0.16.0' }),
    url: TEST_URL,
    current: { version: 'bad', commit: 'c', source: 's' },
  });
  assert.equal(badCurrent.ok, false);
  assert.ok(badCurrent.error.includes('当前版本号不合法'));
  assert.ok(badCurrent.error.includes('bad'));
});

test('checkUpstreamVersion 网络异常不抛出，返回结构化错误', async () => {
  const thrown = await runCheck({
    fetchImpl: async () => { throw new Error('network down'); },
    url: TEST_URL,
    current: CURRENT,
  });
  assert.equal(thrown.ok, false);
  assert.ok(thrown.error.includes('network down'));
  assert.equal(thrown.currentVersion, '0.15.51');
  assert.equal(thrown.currentCommit, CURRENT.commit);
  assert.equal(thrown.sourceUrl, TEST_URL);
  const rejected = await runCheck({
    fetchImpl: () => Promise.reject(new Error('ECONNRESET')),
    url: TEST_URL,
    current: CURRENT,
  });
  assert.equal(rejected.ok, false);
  assert.ok(rejected.error.includes('ECONNRESET'));
  const stringError = await runCheck({
    fetchImpl: async () => { throw 'boom'; },
    url: TEST_URL,
    current: CURRENT,
  });
  assert.equal(stringError.ok, false);
  assert.equal(stringError.error, 'boom');
});

test('checkUpstreamVersion 超时（fetch 永不 resolve）返回结构化错误并中止信号', async () => {
  /** @type {any} */
  let observedSignal = null;
  const fetchImpl = (url, init) => {
    observedSignal = init.signal;
    return new Promise(() => {});
  };
  const started = Date.now();
  const result = await runCheck({ fetchImpl, url: TEST_URL, current: CURRENT, timeoutMs: 20 });
  const elapsed = Date.now() - started;
  assert.equal(result.ok, false);
  assert.ok(result.error.includes('版本检查超时'));
  assert.ok(result.error.includes('20'));
  assert.equal(result.currentVersion, '0.15.51');
  assert.equal(result.sourceUrl, TEST_URL);
  assert.ok(observedSignal instanceof AbortSignal);
  assert.equal(observedSignal.aborted, true);
  assert.ok(elapsed < 2000, `超时应尽快返回，实际 ${elapsed} ms`);
});

test('checkUpstreamVersion 超时（fetch 监听 abort 后 reject）仍返回超时错误', async () => {
  const fetchImpl = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new Error('aborted by signal')), { once: true });
  });
  const result = await runCheck({ fetchImpl, url: TEST_URL, current: CURRENT, timeoutMs: 20 });
  assert.equal(result.ok, false);
  assert.ok(result.error.includes('版本检查超时'));
  assert.equal(result.currentVersion, '0.15.51');
});

test('checkUpstreamVersion 在 fetch 实现不可用时返回结构化错误', async () => {
  const result = await runCheck({ fetchImpl: null, url: TEST_URL, current: CURRENT });
  assert.equal(result.ok, false);
  assert.ok(result.error.includes('fetch 实现不可用'));
  assert.equal(result.currentVersion, '0.15.51');
  assert.equal(result.currentCommit, CURRENT.commit);
  assert.equal(result.sourceUrl, TEST_URL);
  assert.equal(result.upstreamUrl, CURRENT.source);
});
