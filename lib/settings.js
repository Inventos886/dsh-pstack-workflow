// 全局设置（$DSH_HOME/pstack-workflow/settings.json）的默认值、解析、文件读写与文件锁。
// 只用 node: 内置模块；不读写其他插件的状态目录或 sidecar 域。

import { open, mkdir, rm, rename, stat, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export const GATE_MODES = Object.freeze(['follow', 'on', 'off']);
export const DEFAULT_SETTINGS = Object.freeze({ potetoDefault: false, gateMode: 'follow' });

const SETTINGS_KEYS = Object.freeze(['potetoDefault', 'gateMode']);
const LOCK_RETRY_MS = 20;
const LOCK_MAX_RETRIES = 100;
const LOCK_STALE_MS = 30_000;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(target, key) {
  return Object.prototype.hasOwnProperty.call(target, key);
}

/** 解析 $DSH_HOME：env.DSH_HOME 为非空字符串时使用，否则回退 ~/.dsh。 */
export function resolveDshHome(env = process.env) {
  const override = env?.DSH_HOME;
  if (typeof override === 'string' && override.length > 0) return override;
  return path.join(os.homedir(), '.dsh');
}

/** 本插件设置文件的路径：<home>/pstack-workflow/settings.json。 */
export function settingsPath(home = resolveDshHome()) {
  return path.join(home, 'pstack-workflow', 'settings.json');
}

/**
 * 校验并规范化设置对象。
 * strict=true（PUT 请求）要求仅含已知键且两个字段齐全；strict=false（读取文件）忽略未知键并补默认值。
 */
export function parseSettings(value, { strict = true } = {}) {
  if (!isPlainObject(value)) throw new TypeError('设置必须是 JSON 对象');
  if (strict) {
    for (const key of Object.keys(value)) {
      if (!SETTINGS_KEYS.includes(key)) throw new TypeError(`未知的设置项：${key}`);
    }
  }
  const hasDefault = hasOwn(value, 'potetoDefault');
  const hasMode = hasOwn(value, 'gateMode');
  if (strict && !hasDefault) throw new TypeError('缺少设置项：potetoDefault');
  if (strict && !hasMode) throw new TypeError('缺少设置项：gateMode');
  const potetoDefault = hasDefault ? value.potetoDefault : DEFAULT_SETTINGS.potetoDefault;
  const gateMode = hasMode ? value.gateMode : DEFAULT_SETTINGS.gateMode;
  if (typeof potetoDefault !== 'boolean') throw new TypeError('设置项 potetoDefault 必须是布尔值');
  if (typeof gateMode !== 'string' || !GATE_MODES.includes(gateMode)) {
    throw new TypeError(`设置项 gateMode 必须是 ${GATE_MODES.join(' / ')} 之一`);
  }
  return { potetoDefault, gateMode };
}

/** 读取设置文件：缺失或内容损坏时回落默认值；其他 I/O 错误向上抛出。 */
export function readSettingsFile(filePath) {
  let raw;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { ...DEFAULT_SETTINGS };
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
  try {
    return parseSettings(parsed, { strict: false });
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function acquireLock(lockPath) {
  let retries = 0;
  for (;;) {
    try {
      const handle = await open(lockPath, 'wx');
      try {
        await handle.writeFile(`${process.pid}\n`, 'utf8');
      } catch {
        // 写入 pid 失败不影响锁的独占性。
      }
      return handle;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
    let info;
    let missing = false;
    try {
      info = await stat(lockPath);
    } catch (error) {
      if (error?.code === 'ENOENT') missing = true;
      else throw error;
    }
    const stale = !missing && Date.now() - info.mtimeMs > LOCK_STALE_MS;
    if (stale) {
      await rm(lockPath, { force: true });
    }
    if (retries >= LOCK_MAX_RETRIES) break;
    retries += 1;
    if (missing || stale) continue;
    await delay(LOCK_RETRY_MS);
  }
  throw new Error(`无法获取设置文件锁：${lockPath}（等待超时）`);
}

/** 在文件锁内读取当前设置、合并并严格校验 patch，原子写回后返回新设置。 */
export async function updateSettingsFile(filePath, patch) {
  if (!isPlainObject(patch)) throw new TypeError('设置 patch 必须是 JSON 对象');
  await mkdir(path.dirname(filePath), { recursive: true });
  const lockPath = `${filePath}.lock`;
  let handle;
  try {
    handle = await acquireLock(lockPath);
    const current = readSettingsFile(filePath);
    const merged = parseSettings({ ...current, ...patch }, { strict: true });
    const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(tempPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
      await rename(tempPath, filePath);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => {
        // 清理临时文件失败时保留原始错误。
      });
      throw error;
    }
    return merged;
  } finally {
    if (handle) {
      await handle.close().catch(() => {
        // 关闭锁句柄失败时继续清理锁文件。
      });
      await rm(lockPath, { force: true }).catch(() => {
        // 释放锁失败时不覆盖原始错误。
      });
    }
  }
}

/** 创建内存缓存的设置存储：构造时同步读取文件，update 成功后替换冻结缓存。 */
export function createSettingsStore(home = resolveDshHome()) {
  const filePath = settingsPath(home);
  let cache = Object.freeze({ ...readSettingsFile(filePath) });
  return {
    path: filePath,
    get() {
      return cache;
    },
    async update(patch) {
      const next = await updateSettingsFile(filePath, patch);
      cache = Object.freeze({ ...next });
      return cache;
    },
  };
}
