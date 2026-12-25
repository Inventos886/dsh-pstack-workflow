// 钉定的 pstack 上游快照元数据与版本检查地址。
// 快照目录 upstream/pstack/ 与 upstream/lock.json 必须与此处保持一致。

/** 本包随包技能所依据的上游版本。 */
export const PINNED_UPSTREAM = Object.freeze({
  version: '0.15.51',
  commit: 'aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb',
  source: 'https://github.com/backnotprop/pstack',
});

/** 上游版本检查读取的 plugin.json 地址（上游仓库根目录）。 */
export const UPSTREAM_VERSION_URL = 'https://raw.githubusercontent.com/backnotprop/pstack/main/plugin.json';
