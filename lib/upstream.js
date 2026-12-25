// 钉定的上游快照元数据与版本检查地址。
// 快照目录 upstream/pstack/ 与 upstream/lock.json 必须与 PINNED_UPSTREAM 保持一致；
// upstream/cursor-team-kit/ 与 upstream/cursor-team-kit/lock.json 必须与 PINNED_CURSOR_TEAM_KIT 保持一致。

/** 本包随包技能所依据的上游版本。 */
export const PINNED_UPSTREAM = Object.freeze({
  version: '0.15.51',
  commit: 'aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb',
  source: 'https://github.com/backnotprop/pstack',
});

/** 随包附带的 Cursor Team Kit 技能上游快照元数据。 */
export const PINNED_CURSOR_TEAM_KIT = Object.freeze({
  source: 'https://github.com/cursor/plugins',
  commit: 'ca782ed8b3c2c521cead8e1720d55c3a5dbf2347',
  path: 'cursor-team-kit',
  skills: Object.freeze(['control-cli', 'control-ui', 'deslop']),
});

/** 上游版本检查读取的 plugin.json 地址（上游仓库根目录）。 */
export const UPSTREAM_VERSION_URL = 'https://raw.githubusercontent.com/backnotprop/pstack/main/plugin.json';
