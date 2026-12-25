# pstack DSH 兼容插件（首批）验收报告

- 任务：pstack-dsh-rebuild
- 日期：2026-12-25
- 需求规格：[requirements-pstack-dsh-rebuild.md](./requirements-pstack-dsh-rebuild.md)
- 设计/实现说明：[design-pstack-dsh-rebuild-01.md](./design-pstack-dsh-rebuild-01.md)
- 验收方式：build-only（用户对齐卡确认）；构建与静态检查通过。

## 1. 验证环境

- 工作区：`/home/dsh/dsh-pstack-workflow`（本次新建 git 仓库，改动尚未提交）
- Node v24.21.0、pnpm 11.21.0；已安装 devDependencies：typescript 5.9.3、eslint 10.17.0、@eslint/js 10.0.1、globals 17.15.1、@types/node 24.19.5。
- DSH 安装版本 0.3.0-rc.5（`/usr/lib/node_modules/@deepseek-ai/dsh/package.json`）。
- 上游快照：pstack 0.15.51，commit `aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb`，来源 `https://github.com/backnotprop/pstack`。

## 2. 执行的命令与结果（lead 亲自复核）

| 命令 | 结果 |
| --- | --- |
| `pnpm run ci` | 退出码 0，依次通过 build、typecheck、lint、check:manifest、check:skills、test |
| `pnpm run build` | `generated 25 skills at dist/pstack (pstack 0.15.51)` |
| `pnpm run typecheck` | exit 0 |
| `pnpm run lint` | exit 0 |
| `pnpm run check:manifest` | `check-manifest: ok (dsh-pstack-workflow)` |
| `pnpm run check:skills` | `known out-of-scope skill references (allowed): 1`（`../benchmark-checklist/SKILL.md`，来自 `skills/principle-explain-the-number/SKILL.md`）；`check-skills: ok (25 skills, 24 principles, 22 playbooks, dist/pstack matches a fresh build)` |
| `pnpm test` | tests 121 / pass 121 / fail 0 / duration_ms≈2381 |
| `node --input-type=module -e "import('./index.js')..."` | 导出 `apply`、`inject`（`tools`、`skills`、`webServer`、`storageDomain`）、`name` |
| `stat -c '%A' dist/pstack/skills/poteto-mode/scripts/worktree-audit.sh` | `-rwxr-xr-x` |

子代理在实现过程中额外执行并报告的验证（lead 复核了产物与 `ci`，未逐条重跑其负向实验）：T2 的生成确定性两次 sha256 一致、篡改 dist/lock/加入范围外技能的负向检查均 exit 1、`--out /` 与仓库根被拒绝；T3 的 `/tmp/t3-smoke.mjs` 冒烟覆盖；T5 的假 client 冒烟；T6 的 `/tmp` 副本破坏 8 处验证 check-manifest 失败路径。

## 3. 验收标准逐项核对

| 编号 | 验收标准 | 结果 | 证据 |
| --- | --- | --- | --- |
| AC-1 | 聚合 `ci` 全部通过 | 通过 | `pnpm run ci` 退出码 0；各阶段输出见第 2 节 |
| AC-2 | 核心技能集 25 个技能及文件完整、frontmatter 合法、name 与目录一致 | 通过 | `check-skills: ok (25 skills, 24 principles, 22 playbooks, ...)`；`tests/static.test.js` 断言 25 个核心技能、无范围外目录 |
| AC-3 | 上游快照与适配产物一致、转换可重复 | 通过 | `check-skills.mjs` 在临时目录重新生成并逐字节比较 `dist/pstack` 通过；T2 报告两次生成 sha256 一致 |
| AC-4 | `cordis.patch.yml` 可解析、入口/客户端/技能目录存在、package exports 与 dsh.client 指向实际产物 | 通过 | `check-manifest: ok (dsh-pstack-workflow)`；`scripts/check-manifest.mjs` 求值 `bundledSkillDir` 表达式并断言等于 `dist/pstack/skills` 且 `poteto-mode/SKILL.md` 存在 |
| AC-5 | 门禁纯逻辑与守卫规则单元测试覆盖 | 通过 | `tests/gate.test.js` 18 项、`tests/injector.test.js` 21 项、`tests/gate-tool.test.js` 14 项、`tests/settings.test.js` 18 项（含状态解析、三条规则通过/拒绝、失败放行、注入去重、工具动作校验） |
| AC-6 | 设置区块注册代码与客户端产物存在；版本/设置/并发测试覆盖 | 通过 | `tests/client.test.js` 9 项（vm 假 `__ModuleLoader__`/React/ctx/fetch）、`tests/version.test.js` 15 项、`tests/routes.test.js` 17 项、`tests/settings.test.js` 18 项；`check-manifest` 核对 `./client` 与文件存在 |
| AC-7 | 未引入范围外技能、检查点、系统提示注入或旧插件代码副本 | 通过 | `tests/static.test.js` 9 项：host/client/lib 无 `systemPrompt`、无检查点标识、无旧插件名称；client 只注册 `settings.section`；运行时零依赖；overrides 恰好设计所列 6 个文件 |
| AC-8 | README 与 AGENTS.md 存在且说明构建、测试命令和已知限制 | 通过 | `README.md`（用户向：功能、安装、使用、范围与限制、署名）、`AGENTS.md`（AI 向：目录、命令、实现约定、已知坑）；`check-manifest.mjs` 校验两文件存在 |

## 4. 未验证项（按 build-only 验收范围）

- 未把插件安装进 DSH profile，未在真实 DSH 会话中验证技能出现在技能目录、被模型读取或触发。
- 未在运行态验证 `ctx.tools.guard` 拦截、`agent/pre-step` 技能与上下文注入、sidecar 域 `pstack_workflow` 的真实持久化与恢复、`ctx.webServer` 路由的真实 HTTP 服务。
- 未在浏览器验证设置区块的渲染、保存与卸载清理；仅用假 React/ctx/fetch 单测。
- 未执行真实联网的上游版本检查（测试全部注入假 fetch）；默认 raw 地址在本机探测时曾返回 503。
- 安装安装依赖与 `pnpm install` 已在本机执行；`pnpm run ci` 本身不访问网络（仅在 `pnpm install` 时访问 registry）。

## 5. 剩余限制与偏差

- 门禁只拦截 `write`、`edit`、`apply_patch`、`subagent`、`subagent_fork`；`bash`、`run_code` 内写入与派发不被拦截。
- `skill_required` 依赖 pre-step 注入并持久化 `skillLoaded`；若技能提供方不可用，写工具持续被拒绝，直到技能可用。
- 与旧插件 `dsh-pstack-prive` 同时启用存在同名技能与冲突，本次未解决共存。
- 范围外技能仅 1 条路径引用被登记允许（`benchmark-checklist`），其余为名称提及；DSH 适配文档已说明未随包。
- `watch-pr/github.test.ts` 使用 `bun:test`，本环境未运行该 TS 测试；`worktree-audit.sh` 只搜索 `*.jsonl.zstd`，不匹配明文日志。
- 上游快照从既有钉定快照复制（调查时 `raw.githubusercontent.com` 返回 503）；`backnotprop/pstack` 当前 `main` HEAD `8b6f0a1f...` 的 `plugin.json` 版本同为 0.15.51。
- 新仓库已 `git init`，本次改动尚未提交。

## 6. 交付文件清单

- 仓库根：`package.json`、`cordis.patch.yml`、`index.js`、`client.js`、`tsconfig.json`、`eslint.config.js`、`.gitignore`、`icon.svg`、`README.md`、`AGENTS.md`、`pnpm-lock.yaml`。
- `locale/en.json`、`locale/zh.json`。
- `lib/`：`settings.js`、`session-store.js`、`gate.js`、`injector.js`、`gate-tool.js`、`version.js`、`routes.js`、`playbooks.js`、`upstream.js`。
- `upstream/`：`lock.json`、`pstack/`（67 文件快照）。
- `overrides/pstack/`：6 个 DSH 适配覆盖文件。
- `scripts/`：`generate-skills.mjs`、`check-skills.mjs`、`check-manifest.mjs`。
- `dist/pstack/`：生成的 68 文件技能树（25 个技能）。
- `tests/`：8 个测试文件共 121 项测试。
- `.engineering-workflow/pstack-dsh-rebuild/`：需求规格、设计/实现说明、本验收报告。
