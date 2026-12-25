# AGENTS.md

面向 AI 的仓库维护说明；功能、用法、范围与限制只维护在 [README.md](README.md)。

## 目录结构

- `index.js`：宿主入口，导出 `name`、`inject`（`tools`、`skills`、`webServer`、`storageDomain`）与 `apply(ctx)`。
- `client.js`：浏览器入口，`window.__ModuleLoader__.load` 模块，注册 `settings.section` 槽的设置区块与 `conversation.view` 槽的会话标签页“pstack 状态”。
- `lib/`：纯逻辑模块（运行时不导入 DSH 包）。
  - `settings.js`：全局设置默认值、校验、文件锁读写与同步缓存。
  - `session-store.js`：sidecar 域 `pstack_workflow` 的 `sessions` 表读写。
  - `gate.js`：预设门槛、状态解析、写入前置条件与守卫判定。
  - `injector.js`：`agent/pre-step` 技能消息与门禁上下文注入器。
  - `gate-tool.js`：`pstack_gate` 工具定义。
  - `version.js`：semver 比较与上游版本检查。
  - `routes.js`：`/api/pstack-workflow/*` 路由、loopback 栅栏与 JSON 读写。
  - `playbooks.js`：22 个 playbook 名称；`upstream.js`：pstack 与 cursor-team-kit 的钉定元数据及版本检查地址。
- `upstream/pstack/`：pstack 原生技能集上游快照（60 个技能，含 `poteto-mode` 的 playbooks、references、scripts 与 `worker.md`）；`upstream/lock.json`：pstack 钉定记录。
- `upstream/cursor-team-kit/`：pstack 引用的 Cursor Team Kit 技能上游快照（恰好 `deslop`、`control-ui`、`control-cli` 3 个技能，附 LICENSE 与 `lock.json` 钉定记录，来源 `cursor/plugins`）。两个快照都保持原样；不引入 `dsh-pstack-prive` 的其他额外技能（如 `domain-modeling`、`writing-for-agents`）。
- `overrides/pstack/`：DSH 适配覆盖文件（恰好 27 个：`docs/harness/dsh.md`；`poteto-mode`、`principle-type-system-discipline`、19 个含 Cursor 名称的技能适配提示、`poteto-help` 与 `setup-pstack` 的 DSH 版 `SKILL.md`；`poteto-mode/scripts/` 下的 `worktree-audit.sh`、`watch-pr/github.ts` 与 `github.test.ts`）。
- `scripts/`：`generate-skills.mjs`（生成）、`check-skills.mjs`（生成一致性/技能结构）、`check-manifest.mjs`（清单与装配）。
- `dist/pstack/`：生成的随包技能树（60 个 pstack 技能 + 3 个 Cursor Team Kit 技能 + `cursor-team-kit/LICENSE` 与 `lock.json`），不要手改；由 `pnpm run build` 重建。
- `tests/`：Node 内置测试（离线，注入假对象）。
- `.engineering-workflow/`：需求规格、设计与验收文档（`pstack-dsh-rebuild/`、`pstack-status-tab/`、`pstack-vendored-skills/`）。

## 命令

- 安装依赖：`pnpm install`（仅 devDependencies：typescript、eslint、@eslint/js、globals、@types/node）。
- 生成技能树：`pnpm run build`。
- 类型检查：`pnpm run typecheck`（checkJs + JSDoc，覆盖 `index.js`、`client.js`、`lib/`、`scripts/`、`tests/`）。
- 静态检查：`pnpm run lint`。
- 清单检查：`pnpm run check:manifest`（需先 build）。
- 技能检查：`pnpm run check:skills`。
- 单测：`pnpm test`。
- 聚合检查：`pnpm run ci`（顺序：build → typecheck → lint → check:manifest → check:skills → test）。

## 实现约定

- 运行时零依赖，只用 `node:` 内置模块与本包文件；不改 `package.json` 增加运行期依赖。
- 命名空间：包 `dsh-pstack-workflow`、cordis 行 `pstack-workflow` / `pstack-workflow-skills`、技能提供方 `pstack-workflow`、状态目录 `$DSH_HOME/pstack-workflow/`、sidecar 域 `pstack_workflow`、HTTP 前缀 `/api/pstack-workflow`、客户端模块与 locale 命名空间 `pstack-workflow`。不得复用旧插件名称。
- 客户端 `client.js`：`inject` 含 `slots`、`locale`、`sessions`；只 `require('react')`，不导入 DSH 客户端包（保持运行时零依赖）。会话标签页通过 `ctx.sessions.binding(sessionId).eventSource` 的 `getSnapshot()`/`subscribe()` 订阅会话事件，仅当事件窗口变化含 durable 条目（`type === 'event'`）时重新读取现有 `GET /api/pstack-workflow/session?id=<sessionId>`，忽略 `type === 'transient'` 的流式分片（`assistant/live-chunk`），不逐片请求；读取结果与当前展示的规范化状态相同时跳过 `setState`，避免无意义重渲染。不新增或修改 HTTP 路由；禁止用 `setInterval`/`setTimeout` 做定时轮询。
- 会话标签页的可见位置（直接显示在标签栏或收入“…”菜单）由 DSH 标准布局与固定规则决定，插件不控制，也不修改 DSH 本体；用户可见的展示内容、用法与限制只维护在 [README.md](README.md)。
- 不使用 `ctx.systemPrompt`；门禁只通过 `ctx.tools.guard`、`pstack_gate` 与 `agent/pre-step` 实现。不实现检查点。
- 守卫与注入器读取状态失败时放行（失败开放）；`resolveState` 同步读取 sidecar 缓存与设置缓存。
- `skill_required` 依赖注入器把技能消息写入会话并持久化 `skillLoaded`；技能消息按 `source.kind='skill-invocation'`、`name='poteto-mode'` 去重；门禁上下文按 `source.kind='pstack-workflow-gate'` 与 `key`（当前 playbook 或 `-`）去重，保留 `decision` 其他字段。去重同时检查当前 step 的 `payload.messages`/`decision.messages` 与会话可见历史（`session.surface.nodes` 经 `session.eventAt` 读取的 `user/message` 事件）；`agent/pre-step` 的 `payload.messages` 只是本 step 认领的新消息，不含历史，不得只据此判重。
- 技能文本只允许通过 `overrides/` 做 DSH 适配；`upstream/` 保持原样（pstack 技能与 cursor-team-kit 技能原样随包）。改覆盖文件后运行 `pnpm run build && pnpm run check:skills`。
- 测试必须离线：版本检查注入假 fetch，路由用假 req/res，客户端用假 `window.__ModuleLoader__` 与假 React/ctx/fetch（标签页测试注入假 `sessions`/事件源）；不发起真实网络请求，不运行真实 DSH 会话。

## 已知坑

- `dist/pstack/` 是生成产物，手改会被 `check:skills` 判为漂移；`check:manifest` 依赖 build 已生成 `dist/pstack/skills`。
- 技能计数必须同步：`scripts/generate-skills.mjs` 复制两个上游快照，`scripts/check-skills.mjs`、`tests/static.test.js`、README 与 AGENTS 都按 60 个 pstack + 3 个 cursor-team-kit = 63 个技能校验；改快照或锁定时同步这些位置与 `lib/upstream.js`。
- `check:skills` 扫描相对引用时跳过围栏代码块，避免把 `show-me-your-work` 示例 TSV 里的 `scripts/snapshot.sh` 之类示例数据误报为缺失文件。
- `cordis.patch.yml` 的 `bundledSkillDir` 用 `!!js` 表达式按本包 `package.json` 解析；改包名时同步该表达式与 `scripts/check-manifest.mjs`。
- `worktree-audit.sh` 只搜索 `*.jsonl.zstd`，明文会话日志不匹配。
- `watch-pr/github.test.ts` 使用 `bun:test`，本仓库测试不运行它；只做脚本适配的静态断言。
- 上游版本检查的默认 raw 地址在开发机曾返回 503；不要把它作为测试的联网依据。
- `storageDomain` 的 `valueSchema` 使用带 `parse` 方法的普通对象；若 DSH 升级要求 zod 方法需同步调整 `lib/session-store.js`。
- “pstack 状态”标签页订阅 `sessions.binding(sessionId).eventSource`；绑定或事件源不可用时只做首次读取、不订阅（不抛错，也不实时更新）。事件窗口快照的 `change` 需含 durable 条目（`type === 'event'`，含 `settle-assistant` 的持久结算）才触发重新读取；`append` 的 `transient` 分片（`assistant/live-chunk`）不算会话事件变化，不得对每次订阅通知都发请求。事件到达时若已有请求在途只合并一次补读；卸载或切换会话后忽略迟到响应。
- 全局设置变更（`gateMode`/`potetoDefault`）不会产生当前会话事件，而标签页不轮询，因此要等下一次会话事件到达或重新打开标签页后才刷新；读取失败时显示“读取会话状态失败”与错误详情，并可用“重试”再次读取。不要加定时器“修复”，用户可见限制见 [README.md](README.md)。
