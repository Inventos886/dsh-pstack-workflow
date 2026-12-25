import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  GATE_MODES,
  DEFAULT_SETTINGS,
  resolveDshHome,
  settingsPath,
  parseSettings,
  readSettingsFile,
  updateSettingsFile,
  createSettingsStore,
} from '../lib/settings.js';

/** @template T @param {(dir: string) => Promise<T>} run @returns {Promise<T>} */
async function withTempDir(run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pstack-settings-'));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('GATE_MODES 与 DEFAULT_SETTINGS 的值与不可变性', () => {
  assert.deepEqual([...GATE_MODES], ['follow', 'on', 'off']);
  assert.deepEqual({ ...DEFAULT_SETTINGS }, { potetoDefault: false, gateMode: 'follow' });
  assert.ok(Object.isFrozen(GATE_MODES));
  assert.ok(Object.isFrozen(DEFAULT_SETTINGS));
});

test('resolveDshHome 使用非空 DSH_HOME，否则回退 ~/.dsh', () => {
  assert.equal(resolveDshHome({ DSH_HOME: '/custom/dsh-home' }), '/custom/dsh-home');
  assert.equal(resolveDshHome({ DSH_HOME: '' }), path.join(os.homedir(), '.dsh'));
  assert.equal(resolveDshHome({ DSH_HOME: '   ' }), '   ');
  assert.equal(resolveDshHome({}), path.join(os.homedir(), '.dsh'));
  assert.equal(resolveDshHome(/** @type {any} */ ({ DSH_HOME: 42 })), path.join(os.homedir(), '.dsh'));
  assert.equal(resolveDshHome(), path.join(os.homedir(), '.dsh'));
});

test('settingsPath 指向 <home>/pstack-workflow/settings.json', () => {
  assert.equal(settingsPath('/home/user/.dsh'), path.join('/home/user/.dsh', 'pstack-workflow', 'settings.json'));
});

test('parseSettings 严格校验：接受完整合法对象并返回新对象', () => {
  const input = { potetoDefault: true, gateMode: 'on' };
  const parsed = parseSettings(input);
  assert.deepEqual(parsed, { potetoDefault: true, gateMode: 'on' });
  assert.notEqual(parsed, input);
  assert.deepEqual(parseSettings({ potetoDefault: false, gateMode: 'off' }), { potetoDefault: false, gateMode: 'off' });
  assert.deepEqual(parseSettings({ potetoDefault: false, gateMode: 'follow' }, { strict: true }), { potetoDefault: false, gateMode: 'follow' });
});

test('parseSettings 严格校验：未知键、缺失字段与非对象均报 TypeError', () => {
  assert.throws(() => parseSettings({ potetoDefault: true, gateMode: 'on', unknown: 1 }), /未知的设置项：unknown/);
  assert.throws(() => parseSettings({ gateMode: 'on' }), /缺少设置项：potetoDefault/);
  assert.throws(() => parseSettings({ potetoDefault: true }), /缺少设置项：gateMode/);
  assert.throws(() => parseSettings({}), /缺少设置项：potetoDefault/);
  for (const value of [null, undefined, [], 'settings', 42, true]) {
    assert.throws(() => parseSettings(value), /设置必须是 JSON 对象/);
  }
});

test('parseSettings 字段类型与 gateMode 取值校验', () => {
  for (const potetoDefault of ['true', 1, null, undefined]) {
    assert.throws(() => parseSettings({ potetoDefault, gateMode: 'follow' }), /potetoDefault 必须是布尔值/);
  }
  for (const gateMode of ['always', 'FOLLOW', '', null, 1, undefined]) {
    assert.throws(() => parseSettings({ potetoDefault: false, gateMode }), /gateMode 必须是 follow \/ on \/ off 之一/);
  }
});

test('parseSettings 宽松校验：忽略未知键并补齐缺失字段的默认值', () => {
  assert.deepEqual(parseSettings({}, { strict: false }), { potetoDefault: false, gateMode: 'follow' });
  assert.deepEqual(parseSettings({ gateMode: 'on' }, { strict: false }), { potetoDefault: false, gateMode: 'on' });
  assert.deepEqual(parseSettings({ potetoDefault: true, extra: 'x' }, { strict: false }), { potetoDefault: true, gateMode: 'follow' });
  assert.deepEqual(parseSettings({ potetoDefault: true, gateMode: 'off', extra: 'x' }, { strict: false }), { potetoDefault: true, gateMode: 'off' });
  assert.throws(() => parseSettings({ potetoDefault: 'yes' }, { strict: false }), /potetoDefault 必须是布尔值/);
  assert.throws(() => parseSettings({ gateMode: 'bogus' }, { strict: false }), /gateMode 必须是/);
  assert.throws(() => parseSettings(null, { strict: false }), /设置必须是 JSON 对象/);
});

test('readSettingsFile 文件缺失时返回默认值', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'does-not-exist', 'settings.json');
    assert.deepEqual(readSettingsFile(file), { potetoDefault: false, gateMode: 'follow' });
  });
});

test('readSettingsFile 损坏 JSON 或非法字段时回落到默认值', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'settings.json');
    await writeFile(file, '{ not json', 'utf8');
    assert.deepEqual(readSettingsFile(file), { potetoDefault: false, gateMode: 'follow' });
    await writeFile(file, JSON.stringify({ potetoDefault: 'yes', gateMode: 'on' }), 'utf8');
    assert.deepEqual(readSettingsFile(file), { potetoDefault: false, gateMode: 'follow' });
    await writeFile(file, JSON.stringify({ potetoDefault: true, gateMode: 'bogus' }), 'utf8');
    assert.deepEqual(readSettingsFile(file), { potetoDefault: false, gateMode: 'follow' });
    await writeFile(file, JSON.stringify([1, 2, 3]), 'utf8');
    assert.deepEqual(readSettingsFile(file), { potetoDefault: false, gateMode: 'follow' });
  });
});

test('readSettingsFile 对合法文件宽松解析并忽略未知键', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'settings.json');
    await writeFile(file, JSON.stringify({ potetoDefault: true, gateMode: 'off', legacy: 'ignored' }), 'utf8');
    assert.deepEqual(readSettingsFile(file), { potetoDefault: true, gateMode: 'off' });
  });
});

test('readSettingsFile 对非 ENOENT 的 I/O 错误向上抛出', async () => {
  await withTempDir(async (dir) => {
    const blocker = path.join(dir, 'blocker');
    await writeFile(blocker, 'not a directory', 'utf8');
    const nested = path.join(blocker, 'pstack-workflow', 'settings.json');
    assert.throws(() => readSettingsFile(nested), (error) => /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOTDIR');
    assert.throws(() => createSettingsStore(blocker), (error) => /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOTDIR');
  });
});

test('updateSettingsFile 创建目录、合并 patch 并原子写回', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'nested', 'settings.json');
    const first = await updateSettingsFile(file, { potetoDefault: true, gateMode: 'follow' });
    assert.deepEqual(first, { potetoDefault: true, gateMode: 'follow' });
    const second = await updateSettingsFile(file, { gateMode: 'on' });
    assert.deepEqual(second, { potetoDefault: true, gateMode: 'on' });
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { potetoDefault: true, gateMode: 'on' });
    assert.equal(existsSync(`${file}.lock`), false);
  });
});

test('updateSettingsFile 拒绝非法 patch、保留原文件并清理锁与临时文件', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'settings.json');
    const initial = { potetoDefault: true, gateMode: 'on' };
    await writeFile(file, JSON.stringify(initial), 'utf8');
    await assert.rejects(updateSettingsFile(file, { gateMode: 'bogus' }), /gateMode 必须是/);
    await assert.rejects(updateSettingsFile(file, { unknown: true }), /未知的设置项：unknown/);
    await assert.rejects(updateSettingsFile(file, 'nope'), /设置 patch 必须是 JSON 对象/);
    await assert.rejects(updateSettingsFile(file, null), /设置 patch 必须是 JSON 对象/);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), initial);
    assert.deepEqual(await readdir(dir), ['settings.json']);
  });
});

test('两个并发更新在锁内串行合并，不丢更新', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'settings.json');
    await writeFile(file, JSON.stringify({ potetoDefault: false, gateMode: 'follow' }), 'utf8');
    const [left, right] = await Promise.all([
      updateSettingsFile(file, { potetoDefault: true }),
      updateSettingsFile(file, { gateMode: 'on' }),
    ]);
    assert.equal(typeof left.potetoDefault, 'boolean');
    assert.equal(typeof right.gateMode, 'string');
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { potetoDefault: true, gateMode: 'on' });
    assert.deepEqual(await readdir(dir), ['settings.json']);
  });
});

test('残留的过期锁文件可被接管并清理', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'settings.json');
    await writeFile(file, JSON.stringify({ potetoDefault: false, gateMode: 'follow' }), 'utf8');
    const lockPath = `${file}.lock`;
    await writeFile(lockPath, '999999\n', 'utf8');
    const stale = new Date(Date.now() - 60_000);
    await utimes(lockPath, stale, stale);
    const updated = await updateSettingsFile(file, { gateMode: 'on' });
    assert.deepEqual(updated, { potetoDefault: false, gateMode: 'on' });
    assert.equal(existsSync(lockPath), false);
    assert.deepEqual(await readdir(dir), ['settings.json']);
  });
});

test('锁被未过期的他方持有者占用时等待超时失败并保留锁文件', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'settings.json');
    await writeFile(file, JSON.stringify({ potetoDefault: false, gateMode: 'follow' }), 'utf8');
    const lockPath = `${file}.lock`;
    await writeFile(lockPath, '12345\n', 'utf8');
    await assert.rejects(updateSettingsFile(file, { gateMode: 'on' }), /无法获取设置文件锁/);
    assert.equal(existsSync(lockPath), true);
    assert.deepEqual(readSettingsFile(file), { potetoDefault: false, gateMode: 'follow' });
  });
});

test('createSettingsStore 同步读取并缓存，update 成功后替换冻结缓存', async () => {
  await withTempDir(async (dir) => {
    const home = path.join(dir, 'dsh-home');
    const file = settingsPath(home);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ potetoDefault: true, gateMode: 'on' }), 'utf8');
    const store = createSettingsStore(home);
    assert.equal(store.path, file);
    const initial = store.get();
    assert.deepEqual(initial, { potetoDefault: true, gateMode: 'on' });
    assert.ok(Object.isFrozen(initial));
    // 外部改文件不影响内存缓存
    await writeFile(file, JSON.stringify({ potetoDefault: false, gateMode: 'off' }), 'utf8');
    assert.deepEqual(store.get(), { potetoDefault: true, gateMode: 'on' });
    // update 在文件锁内以磁盘当前值为基准合并，并刷新缓存
    await writeFile(file, JSON.stringify({ potetoDefault: true, gateMode: 'on' }), 'utf8');
    const updated = await store.update({ gateMode: 'off' });
    assert.deepEqual(updated, { potetoDefault: true, gateMode: 'off' });
    assert.ok(Object.isFrozen(updated));
    assert.deepEqual(store.get(), { potetoDefault: true, gateMode: 'off' });
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { potetoDefault: true, gateMode: 'off' });
    await assert.rejects(store.update({ bad: 1 }), /未知的设置项：bad/);
    assert.deepEqual(store.get(), { potetoDefault: true, gateMode: 'off' });
  });
});

test('createSettingsStore 在设置文件缺失时使用默认值', async () => {
  await withTempDir(async (dir) => {
    const home = path.join(dir, 'empty-home');
    const store = createSettingsStore(home);
    assert.equal(store.path, settingsPath(home));
    assert.deepEqual(store.get(), { potetoDefault: false, gateMode: 'follow' });
    assert.ok(Object.isFrozen(store.get()));
  });
});
