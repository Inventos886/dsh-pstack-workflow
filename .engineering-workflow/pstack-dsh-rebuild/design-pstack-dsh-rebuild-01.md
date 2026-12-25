# pstack DSH 兼容插件（首批）设计/实现说明 01

- 任务：pstack-dsh-rebuild
- 日期：2026-12-25
- 状态：草稿（待用户确认）
- 对应需求：[requirements-pstack-dsh-rebuild.md](./requirements-pstack-dsh-rebuild.md)
- 目标：在全新工作区从零实现可构建、可安装的 dsh-pstack-workflow Cordis bundle：原生技能文件系统加载核心技能集（25 个技能），纯门禁式 Poteto 控制（三条守卫规则、`pstack_gate` 状态工具、pre-step 技能与状态注入），最小设置区块，上游版本检查；验收为构建与静态检查通过。

## 1. 设计决策总览

| 编号 | 决策 | 选择 | 依据 |
| --- | --- | --- | --- |
| D1 | 实现语言与依赖 | 纯 ESM JavaScript（Node 20+），运行时零依赖；devDependencies 仅 `typescript`、`eslint`、`@eslint/js`、`globals`；测试用 `node --test` | FR-1.2、FR-1.3、NFR-2；沿用 engineering-workflow-gate 与 dsh-version-check 的零构建 JS 模式，避免复制旧插件的 vite-plus 工程 |
| D2 | 包与装配 | 包名 `dsh-pstack-workflow`；根 `cordis.patch.yml` 插入本插件行与 `dsh-skill-filesystem` 技能提供方行；客户端用原生 `window.__ModuleLoader__.load` 格式的 `client.js` | FR-1.4、FR-2.1、FR-2.3；见 4.1 |
| D3 | 技能内容来源与转换 | `upstream/pstack/` 存放核心技能集上游快照，`overrides/pstack/` 存放 DSH 适配覆盖文件，`scripts/generate-skills.mjs` 复制并覆盖生成 `dist/pstack/`；`scripts/check-skills.mjs` 校验可重复性与结构 | FR-3.1 至 FR-3.7；见 4.2 |
| D4 | 全局设置持久化 | `$DSH_HOME/pstack-workflow/settings.json`，文件锁 + 原子重命名；插件内持有同步缓存供守卫与注入器同步读取 | FR-4.2、FR-7.1、FR-7.2；见 4.3 |
| D5 | 会话状态 | DSH `storageDomain` sidecar 域 `pstack_workflow`（`layout: per-record`）表 `sessions`，记录 `{ workflowEnabled, skillLoaded, playbook }`；`table.get` 同步读，供守卫同步判定 | FR-4.3、FR-7.3；见 4.4 |
| D6 | Poteto 门禁 | `ctx.tools.guard` 工具守卫 + `ctx.tools.register` 注册 `pstack_gate` + `agent/pre-step` 注入技能与状态消息；不使用 `ctx.systemPrompt` 任何接口 | FR-4.4 至 FR-4.7；见 4.5 |
| D7 | 设置区块通信 | 宿主用 `ctx.webServer.register` 注册 `/api/pstack-workflow/*` 路由（loopback/同源栅栏）；客户端 `client.js` 用 `fetch` 读写；通过 `settings.section` 槽注册最小设置区块 | FR-5.1、FR-5.3；见 4.6；沿用 dsh-version-check 的零依赖 HTTP 模式，避免 typert 远程依赖 |
| D8 | 上游版本检查 | `lib/version.js` 纯函数（semver 比较 + 可注入 fetch），上游地址 `https://raw.githubusercontent.com/backnotprop/pstack/main/plugin.json`；只读 HTTP 路由 `GET /api/pstack-workflow/version-check` 触发 | FR-6.1 至 FR-6.4；见 4.7 |
| D9 | 命名空间隔离 | 包 `dsh-pstack-workflow`；cordis 行 `pstack-workflow`、`pstack-workflow-skills`；技能提供方 `pstack-workflow`；状态目录 `$DSH_HOME/pstack-workflow/`；sidecar 域 `pstack_workflow`；HTTP 前缀 `/api/pstack-workflow`；客户端模块 id 与 locale 命名空间 `pstack-workflow` | NFR-5；全部不同于旧插件占用的名称 |

## 2. 目录结构与文件职责

仓库根为当前工作区 `/home/dsh/dsh-pstack-workflow`（新建 git 仓库）。

```text
package.json                 包清单：exports、files、dsh.bundle.patch、dsh.client、engines、scripts
cordis.patch.yml             装配本插件与随包技能提供方
index.js                     宿主入口：apply(ctx) 装配设置、会话存储、工具、守卫、注入器、HTTP 路由
client.js                    浏览器入口：注册 pstack-workflow 设置区块（settings.section 槽）
icon.svg                     插件图标（原创新 SVG）
locale/en.json               Plugin Manager 元数据：meta.title / meta.description
locale/zh.json               同上（中文）
tsconfig.json                checkJs 类型检查配置（noEmit）
eslint.config.js             ESLint 9 flat config
.gitignore                   忽略 node_modules、.tmp 等
README.md                    用户向：是什么、如何安装、怎么用、限制
AGENTS.md                    AI 向：目录结构、命令、约定、坑
lib/
  settings.js                全局设置默认值、解析、文件读写与锁、内存存储对象
  session-store.js           storageDomain 域声明与会话记录读写
  gate.js                    Poteto 门禁纯逻辑：预设门槛、状态解析、缺项计算、守卫判定
  injector.js                pre-step 技能消息与门禁状态上下文消息的生成、去重与注入器
  gate-tool.js               pstack_gate 工具定义（status / declare_playbook）
  version.js                 semver 比较、上游版本检查（可注入 fetch）
  routes.js                  /api/pstack-workflow/* 路由构造、loopback 栅栏、JSON 读写
  playbooks.js               22 个 playbook 名称常量（守卫与工具共用）
  upstream.js                上游钉定版本/commit/来源 URL 与版本检查地址常量
scripts/
  generate-skills.mjs        由 upstream + overrides 生成 dist/pstack（确定性）
  check-skills.mjs           生成一致性、技能清单、frontmatter、引用与范围检查
  check-manifest.mjs         清单、exports、dsh 字段、cordis.patch.yml 引用与文档存在性检查
upstream/
  lock.json                  上游钉定记录：0.15.51 / commit / 来源
  pstack/                    核心技能集上游快照（poteto-mode/**、24 个 principle-*/**、LICENSE、plugin.json）
overrides/
  pstack/                    覆盖文件（清单见 4.2）
dist/
  pstack/skills/             生成的随包技能树（25 个技能）
  pstack/docs/harness/dsh.md 生成的 DSH 适配文档
  pstack/LICENSE、pstack/plugin.json 随包许可与来源信息
tests/
  settings.test.js、gate.test.js、injector.test.js、gate-tool.test.js、
  version.test.js、routes.test.js、client.test.js、static.test.js
```

## 3. 包清单与装配（4.1）

### 3.1 package.json 关键字段

```json
{
  "name": "dsh-pstack-workflow",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./index.js",
    "./client": "./client.js",
    "./cordis.patch.yml": "./cordis.patch.yml",
    "./locale/*.json": "./locale/*.json",
    "./icon": "./icon.svg",
    "./package.json": "./package.json"
  },
  "files": ["index.js", "client.js", "lib", "dist", "scripts", "upstream/lock.json", "cordis.patch.yml", "locale", "icon.svg", "README.md", "AGENTS.md"],
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": { "platform": "web", "inject": ["@deepseek-ai/dsh-client-locale"] }
  },
  "engines": { "node": ">=20", "dsh": ">=0.3.0-rc.5" },
  "scripts": {
    "build": "node scripts/generate-skills.mjs",
    "typecheck": "tsc -p tsconfig.json",
    "lint": "eslint .",
    "check:manifest": "node scripts/check-manifest.mjs",
    "check:skills": "node scripts/check-skills.mjs",
    "test": "node --test tests/*.test.js",
    "ci": "pnpm run build && pnpm run typecheck && pnpm run lint && pnpm run check:manifest && pnpm run check:skills && pnpm test"
  },
  "devDependencies": { "typescript": "^5 || ^6 || ^7", "eslint": "^9", "@eslint/js": "^9", "globals": "^15" }
}
```

- `engines.dsh` 是否保留在设计实现时以 DSH 版本文档为准；若 `engines.dsh` 语法不被接受则去掉并在 README 写明适用版本 0.3.0-rc.5。
- `devDependencies` 具体版本在实施时由 `pnpm add -D` 写入；不引入任何运行时依赖。
- 若 npm registry 不可用导致无法安装 eslint/typescript，实施时退化为 `node --check` + 自定义静态检查脚本，并在验收报告记录与需求的偏差（见 7 风险）。

### 3.2 cordis.patch.yml

```yaml
# dsh-pstack-workflow bundle patch.
# pstack-workflow 装配门禁、设置路由与版本检查；pstack-workflow-skills
# 用 DSH 原生技能文件系统暴露随包技能树。
- insert:
    - id: pstack-workflow
      name: dsh-pstack-workflow
    - id: pstack-workflow-skills
      name: "@deepseek-ai/dsh-skill-filesystem"
      config:
        providerName: pstack-workflow
        includeDefaultRoots: false
        watch: false
        bundledSkillDir: !!js process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('dsh-pstack-workflow/package.json')), 'dist/pstack/skills')
```

- 随包技能路径基于本包 `package.json` 解析，安装到任意位置都指向 `dist/pstack/skills`（FR-2.3）。
- 技能提供方提供方名 `pstack-workflow`，不覆盖用户默认技能目录（`includeDefaultRoots: false`）。

### 3.3 元数据与资源

- `locale/en.json`、`locale/zh.json` 至少包含 `meta.title`、`meta.description`（英文标题用句式大小写），描述只写本次已实现行为与限制。
- `icon.svg` 为原创 SVG（简单几何标记，≤256 KiB，不超过 512×512 视觉）。
- 不写 `meta.detail`，插件详情页回落到 README。

## 4. 技能快照与生成（4.2，FR-3）

### 4.1 上游快照 `upstream/`

- `upstream/lock.json`：`{ "pstackVersion": "0.15.51", "commit": "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb", "source": "https://github.com/backnotprop/pstack" }`。调查证据：backnotprop/pstack 当前 `main` HEAD 为 `8b6f0a1f7f2bb11009816b76701f03ed5ebb56c7`，其 `.cursor-plugin/plugin.json` 与根 `plugin.json` 版本均为 `0.15.51`，与既有钉定快照一致。
- `upstream/pstack/` 只收核心技能集来源：`skills/poteto-mode/**`、`skills/principle-*/**`（24 个）、`LICENSE`、`plugin.json`。不收其他技能、agents、docs、automations、assets。
- 快照内容从既有钉定快照复制（本次调查 raw.githubusercontent 返回 503，无法直接重拉），属上游 pstack MIT 内容，不是旧插件实现代码。

### 4.2 覆盖文件 `overrides/pstack/`（新编写，不复制旧插件源码）

| 文件 | 改动 | 对应需求 |
| --- | --- | --- |
| `skills/poteto-mode/SKILL.md` | 在标题后加入 DSH 适配说明段落：读 `<pstack>/docs/harness/dsh.md`，其他技能通过技能目录加载而非兄弟路径；其余正文保持上游原文 | FR-3.4、NFR-3 |
| `skills/principle-type-system-discipline/SKILL.md` | 同样加入一行 DSH 适配说明 | FR-3.4 |
| `docs/harness/dsh.md` | 新编写的 DSH 适配文档，覆盖 FR-3.3 要求：子代理工具与 worker 约定（`subagent`/`subagent_fork`，poteto-agent 不可用、按角色模型路由受宿主授权门限制）、`ask_user` 提问卡、skill 调用、til（timeline）工具对应、Cursor 云代理/Projects/Bugbot/Babysit/babysit skill/内联视频/子代理中断/只读沙箱的替代或跳过说明、模型路由限制 | FR-3.3、8.2 |
| `skills/poteto-mode/scripts/worktree-audit.sh` | 会话记录目录改为 `${DSH_HOME:-$HOME/.dsh}/sessions`，用 `zstdcat`/`rg -z` 搜索 `*.jsonl.zstd`（可参考旧实现的语义，但脚本重新编写差异） | FR-3.5 |
| `skills/poteto-mode/scripts/watch-pr/github.ts` | 去掉 Cursor 专有的 Bugbot 判定 token 与 `CURSOR_AUTOMATION_ID` 匹配，保留作者名含 bugbot 判定与 `RUN_ID:` 解析 | FR-3.5 |
| `skills/poteto-mode/scripts/watch-pr/github.test.ts` | 同步移除/调整 Cursor 专有 token 的测试用例 | FR-3.5 |

### 4.3 生成脚本 `scripts/generate-skills.mjs`

1. 读取 `upstream/lock.json` 与 `lib/upstream.js` 的 `PINNED_UPSTREAM`，不一致则退出非零。
2. 清空并重建 `dist/pstack`（仅 `rm -rf dist/pstack`，运行前确认路径在仓库内）。
3. 复制 `upstream/pstack/skills/poteto-mode` 与 `upstream/pstack/skills/principle-*` 到 `dist/pstack/skills/`；复制 `upstream/pstack/LICENSE`、`plugin.json` 到 `dist/pstack/`。
4. 递归覆盖 `overrides/pstack/` 到 `dist/pstack/`（文件级替换；新增 `docs/harness/dsh.md`）。
5. 输出确定性：不写时间戳，不依赖文件系统遍历顺序（排序后复制）。

### 4.4 检查脚本 `scripts/check-skills.mjs`

- 重新生成到临时目录（`os.tmpdir()`）并与 `dist/pstack` 逐文件字节比较；缺失或不同则非零退出并列出文件（FR-3.1、AC-3）。
- 断言技能目录集合恰好为 25 个：`poteto-mode` + 24 个 `principle-*`；每目录含 `SKILL.md`；frontmatter 能解析出 `name`、`description`，且 `name` 等于目录名（FR-3.2）。
- 断言 `poteto-mode/` 含 `worker.md`、`playbooks/` 下恰好 22 个 `.md` 且文件名集合等于 `lib/playbooks.js` 的 `PLAYBOOKS`；含 `references/bugbot-triage.md`、`scripts/worktree-audit.sh`、`scripts/watch-pr/github.ts`。
- 相对引用扫描：扫描生成的 Markdown 中形如 `playbooks/<name>.md`、`../<skill>/SKILL.md`、`<skill>/SKILL.md` 的引用；目标存在则通过；目标缺失但属于范围外列表（architect、arena、swarm、interrogate、signal、deslop、control-ui、control-cli、benchmark-checklist、show-me-your-work、unslop、no-comments、no-prose、blast-radius、automate-me、setup-pstack、figure-it-out、technical-writing、recall、why、how、tdd、make-bot-ui、ketchup 等）则记录为已知未解析引用并允许；缺失目标若在核心集合内或无法归类则非零退出（FR-3.6）。
- 断言 `dist/pstack/skills` 下没有范围外技能目录；断言 `dist/pstack/plugin.json`、`dist/pstack/LICENSE` 存在（FR-3.7）。
- 断言 `upstream/lock.json` 与 `lib/upstream.js` 常量一致；`lib/playbooks.js` 与生成结果一致。

### 4.5 `lib/playbooks.js` 与 `lib/upstream.js`

- `lib/playbooks.js`：`export const PLAYBOOKS = Object.freeze([...22 个名称])`。
- `lib/upstream.js`：`export const PINNED_UPSTREAM = Object.freeze({ version: '0.15.51', commit: 'aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb', source: 'https://github.com/backnotprop/pstack' })`；`export const UPSTREAM_VERSION_URL = 'https://raw.githubusercontent.com/backnotprop/pstack/main/plugin.json'`。

## 5. 全局设置与持久化（4.3，FR-4.2、FR-7.1、FR-7.2）

`lib/settings.js` 导出：

- `GATE_MODES = ['follow', 'on', 'off']`；`DEFAULT_SETTINGS = { potetoDefault: false, gateMode: 'follow' }`。
- `resolveDshHome(env = process.env)`：`env.DSH_HOME` 为非空字符串时用它，否则 `path.join(os.homedir(), '.dsh')`。
- `settingsPath(home)`：`path.join(home, 'pstack-workflow', 'settings.json')`。
- `parseSettings(value, { strict = true } = {})`：对象且仅含已知键；`potetoDefault` 必须为布尔；`gateMode` 必须在 `GATE_MODES`；返回规范化对象。非 strict 用于文件读取宽松处理（未知键忽略），strict 用于 PUT 请求（未知键或缺失字段报 `TypeError`）。
- `readSettingsFile(path)`：`ENOENT` 返回默认值；JSON 解析失败或 `parseSettings` 失败返回默认值；其他 I/O 错误抛出。
- `updateSettingsFile(path, patch)`：在锁内读当前设置、合并严格校验后的 patch、写临时文件后 `rename` 覆盖；返回新设置。
- `createSettingsStore(home)`：构造时同步读文件（真实 I/O 错误向上抛出，使插件启动失败）；返回 `{ path, get(), update(patch) }`；`get()` 返回冻结缓存，`update` 成功后替换缓存。

文件锁实现：`${path}.lock` 以 `open(..., 'wx')` 独占创建；失败时每 20 ms 重试，最多 100 次，超时抛错；锁文件 mtime 超过 30 s 视为过期并删除后重试；释放用 `rm`。锁内所有失败都清理锁文件。

读取语义：

- `potetoDefault`：新建（或尚未 seed 的）主会话的工作流默认开关。
- `gateMode`：`follow`（默认）门禁开启当且仅当会话工作流开启；`on` 门禁始终开启（仍受预设门槛与子代理限制）；`off` 门禁始终关闭。

## 6. 会话状态与 sidecar（4.4，FR-4.3、FR-7.3）

`lib/session-store.js` 导出：

- `SESSION_DOMAIN_NAME = 'pstack_workflow'`、`SESSION_DOMAIN_VERSION = 1`、`SESSION_TABLE = 'sessions'`。
- `parseSessionRecord(value)`：严格校验对象 `{ workflowEnabled: boolean, skillLoaded: boolean, playbook: string | null }`；`playbook` 非 null 时必须在 `PLAYBOOKS` 中。返回新对象。
- `sessionDomainSpec`：`{ name: 'pstack_workflow', version: 1, layout: 'per-record', tables: { sessions: { valueSchema: { parse: parseSessionRecord } } } }`。
- `openSessionStore(storageDomain)`（async）：`await storageDomain.open(sessionDomainSpec)`；返回 `{ get(sessionId) -> record | undefined（同步）, put(sessionId, record) -> Promise<void>, close() }`；`put` 先 `parseSessionRecord` 再 `table.put`；`close` 调用 `domain.close()`。

记录语义：

- `workflowEnabled`：会话级工作流选择；会话首次 seed 时取当时的全局 `potetoDefault`，此后修改全局默认不影响已 seed 会话。
- `skillLoaded`：`poteto-mode` 技能是否已在本会话注入/加载。
- `playbook`：通过 `pstack_gate` 申报的 playbook，未申报为 `null`。

预设门槛与资格（`lib/gate.js`）：

- `potetoSupportsPreset(preset)`：`preset === undefined` 返回 true；`minimal`、`chat` 返回 false；其余返回 true。
- 预设读取：`agentPresets?.presetForSession?.(agent.session) ?? agent.session.header.agentPreset`（`ctx.get('agentPresets')` 可选服务）。
- 资格：`eligible = origin !== 'subagent' && potetoSupportsPreset(preset)`；不合格会话不 seed、不注入、不拦截。
- 注入器与设置/会话路由在会话首次访问时 seed：记录不存在且会话合格时写入 `{ workflowEnabled: settings.potetoDefault, skillLoaded: false, playbook: null }`；写入失败只记日志，读取仍按默认值解析。

## 7. Poteto 纯门禁（4.5，FR-4.4 至 FR-4.7）

### 7.1 `lib/gate.js` 纯逻辑

导出：

- 常量：`POTETO_SKILL_NAME = 'poteto-mode'`；`GATE_ERROR_NAME = 'PstackWorkflowGateError'`；`GATE_DENIED_CODE = 'PSWG_GATE_DENIED'`；`GATE_RULES = ['subagent_kickoff', 'playbook_declare', 'skill_required']`；`WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch'])`；`SUBAGENT_TOOLS = new Set(['subagent', 'subagent_fork'])`。
- `potetoSupportsPreset(preset)`。
- `resolveGate({ preset, origin, record, settings })` 返回：`{ eligible, active, workflowEnabled, gateMode, playbook, skillLoaded, hasRecord }`。计算：
  - `eligible = origin !== 'subagent' && potetoSupportsPreset(preset)`；
  - `workflowEnabled = record ? record.workflowEnabled : settings.potetoDefault`；
  - `active = eligible && (gateMode === 'on' ? true : gateMode === 'off' ? false : workflowEnabled)`；
  - `playbook = record?.playbook ?? null`；`skillLoaded = record?.skillLoaded === true`；`hasRecord = record !== undefined`。
- `expectedWorkerFirstLine(skillDir)`：`Read ${path.join(skillDir, 'worker.md')} before anything else.`。
- `missingWritePreconditions(state)`：返回缺项数组：`!state.skillLoaded` 加 `'skill_required'`；`!state.playbook || !PLAYBOOKS.includes(state.playbook)` 加 `'playbook_declare'`。
- `evaluateGuard(exec, resolveState, { skillDir })`：
  - `exec` 为 DSH ToolExecution：`{ name, arguments, agent }`；`resolveState(agent)` 由入口提供，同步返回 `resolveGate` 结果或抛错。
  - 读状态抛错、返回空、`active !== true` 时返回 `undefined`（放行，失败开放）。
  - `exec.name` 为 `write`/`edit`/`apply_patch`：若 `missingWritePreconditions(state).length > 0`，返回拒绝对象 `{ reason, info: { name: GATE_ERROR_NAME, code: GATE_DENIED_CODE } }`；`reason` 为中文说明：当前门禁已激活、被拒绝的工具名、缺少的规则、必须先调用 `pstack_gate` 的动作、要求不要绕过门禁。
  - `exec.name` 为 `subagent`/`subagent_fork`：`prompt` 必须为字符串且首行（按 `/\r?\n/` 分割的第一行）精确等于 `expectedWorkerFirstLine(skillDir)`；否则拒绝并给出该准确首行。
  - 其他工具（含只读工具、`pstack_gate`、`ask_user`）返回 `undefined`。
- 注意 `arguments` 的键：`write`/`edit` 不解析路径、不做写入范围限制；只判断门禁前置条件。`bash`/`run_code` 不在拦截集合（已知限制）。

### 7.2 `lib/gate-tool.js`：`pstack_gate` 工具

`createGateTool({ resolveState, writeRecord })` 返回 DSH 工具定义：

- `name: 'pstack_gate'`，`resident: true`。
- `description`：说明 Poteto 门禁何时激活、三条规则、`status` 与 `declare_playbook` 用法、写文件前先加载技能并申报 playbook、子代理提示词首行要求。
- `parameters`：`{ type: 'object', additionalProperties: false, required: ['action'], properties: { action: { type: 'string', enum: ['status', 'declare_playbook'] }, playbook: { type: 'string', enum: [...PLAYBOOKS] } } }`。
- `output`：`{ schema: {}, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] }`。
- `execute(args, exec)`：
  - 无 `exec.agent.session` 或状态读取失败 → `throw new Error(...)`；
  - `action === 'status'`：返回 `{ action, eligible, active, workflowEnabled, gateMode, playbook, skillLoaded, playbooks: [...PLAYBOOKS], rules: [...GATE_RULES], missing: state.active ? missingWritePreconditions(state) : [] }`；
  - `action === 'declare_playbook'`：session 不合格或门禁未激活 → `throw new Error('Poteto 门禁未激活...')`；`playbook` 不在 `PLAYBOOKS` → `throw new Error('未知 playbook...可选：...')`；通过则 `await writeRecord(session.id, { workflowEnabled: state.workflowEnabled, skillLoaded: state.skillLoaded, playbook })` 并返回 `{ action, accepted: true, playbook, active: true, skillLoaded, missing }`；
  - 其他 action → `throw new Error(...)`。

### 7.3 `lib/injector.js`：pre-step 技能与状态注入

导出：

- `renderPotetoSkillContent(skill)`：与 DSH `renderSkillContent` 相同格式的 `<skill_content name="poteto-mode">` 文本，含 `<skill_resources>`（`resourceBase` 为 directory 时给出 `Base directory for this skill: <path>` 与相对路径解析提示；url/opaque 同理）与 `<skill_instructions>` 正文。
- `createPotetoSkillMessage(skill)`：`{ id: randomUUID(), role: 'user', content: [{ type: 'text', text }], source: { kind: 'skill-invocation', name: 'poteto-mode', form: 'instructions' } }`。
- `hasPotetoSkillMessage(messages)`：扫描 `source.kind === 'skill-invocation' && source.name === 'poteto-mode'`。
- `gateContextKey(state)`：`state.playbook ?? '-'`。
- `gateContextText(state, workerPath)`：中文简短状态上下文，包含门禁已激活、三条规则、当前 playbook（未申报/名称）、技能加载状态（已加载/未加载）、可用 `pstack_gate` 动作、子代理首行要求（`Read <workerPath> before anything else.`），以及声明后状态变化提示（当 `state.playbook !== null` 时说明已申报）。
- `createGateContextMessage(state, key, workerPath)`：`{ id: randomUUID(), role: 'user', content: [{ type: 'text', text }], source: { kind: 'pstack-workflow-gate', key } }`。
- `hasGateContextMessage(messages, key)`：扫描 source 的 `kind === 'pstack-workflow-gate' && key === key`。
- `createGateInjector({ resolveState, writeRecord, loadSkill, skillDir, logger })` 返回 `async function gateInjector(payload, next)`：
  1. `const decision = await next()`；若 `reject` 或缺少 `payload.agent.session`，直接返回 `decision`。
  2. `try { const state = resolveState(payload.agent); if (!state?.eligible) return decision; ... } catch (e) { logger?.warn?.(...); return decision; }`（注入器故障不影响本轮）。
  3. 若 `!state.hasRecord`：`await writeRecord(session.id, { workflowEnabled: state.workflowEnabled, skillLoaded: state.skillLoaded, playbook: state.playbook })`；失败记日志继续，继续使用内存状态。
  4. 若 `state.active`：
     - 技能注入：`messages = Array.isArray(decision.messages) ? decision.messages : []`；若 `!hasPotetoSkillMessage(messages) && !hasPotetoSkillMessage(payload.messages)`，调用 `loadSkill({ agent, session, signal: payload.signal })`；成功且 `typeof skill.content === 'string'` 则追加 `createPotetoSkillMessage(skill)`、`changed = true`、`skillLoadedNow = true`；加载失败只记日志。
     - `skillLoaded` 持久化：若 `skillLoadedNow` 或（`state.skillLoaded !== true && (hasPotetoSkillMessage(messages) || hasPotetoSkillMessage(payload.messages))`），`await writeRecord(session.id, { ...current, skillLoaded: true })`，更新本地 `skillLoaded`。
     - 上下文注入：`key = gateContextKey(state)`；若 `!hasGateContextMessage(messages, key) && !hasGateContextMessage(payload.messages, key)`，追加 `createGateContextMessage(state, key, workerPath)`，`changed = true`。
  5. `return changed ? { ...decision, messages } : decision`（保留 `decision` 其他字段，如 `startsRequestSeries`）。

注入语义与 FR-4.4 对应：门禁激活后首次 pre-step 注入一次技能消息与一条状态上下文；技能消息按会话日志去重，不重复注入；申报 playbook 后 `gateContextKey` 改变，下一次 pre-step 追加一条新的状态上下文；压缩后旧消息离开当前消息窗口时按同样扫描规则重新注入；不使用任何系统提示接口。

`index.js` 提供 `loadSkill: ({ agent, session, signal }) => ctx.skills.get('poteto-mode', { scope: agent, cwd: resolveCwd(session), signal })`，`resolveCwd(session)` 取 `session?.header?.cwd`，缺失回退 `process.cwd()`。

## 8. 设置 HTTP API 与客户端设置区块（4.6，FR-5）

### 8.1 `lib/routes.js`

导出：`SETTINGS_PATH = '/api/pstack-workflow/settings'`、`SESSION_PATH = '/api/pstack-workflow/session'`、`VERSION_PATH = '/api/pstack-workflow/version-check'`、`isLoopbackRequest(req)`、`createRoutes({ settingsStore, sessionStatus, setSessionWorkflow, versionCheck })`。

`isLoopbackRequest(req)`：`req.socket.remoteAddress` 为 `127.0.0.1`/`::1`/`::ffff:127.0.0.1`；`Host` 头可解析且主机名为 `127.0.0.1`/`localhost`/`[::1]`；`sec-fetch-site !== 'cross-site'`；若带 `Origin` 其 host 必须等于 Host。不满足返回 403。

路由表（每项 `{ kind: 'exact', path, handler }`，与 `ctx.webServer.register` 返回值 dispose 对应）：

| 方法与路径 | 行为 | 成功响应 | 失败响应 |
| --- | --- | --- | --- |
| `GET /api/pstack-workflow/settings` | 返回 `settingsStore.get()` | 200 `{ ok: true, settings }` | 403 `{ ok: false, code: 'forbidden' }`；405 |
| `PUT /api/pstack-workflow/settings` | 读取 JSON body（≤ 64 KiB），`parseSettings(body, { strict: true })` 后 `await settingsStore.update(parsed)` | 200 `{ ok: true, settings }` | 400 `{ ok: false, error }`；403；405；500 `{ ok: false, error }` |
| `GET /api/pstack-workflow/session?id=<id>` | `sessionStatus(id)`：返回 `{ ok: true, status: { sessionId, workflowEnabled, gateMode, active, playbook, skillLoaded } }`；未知 id 404 | 200 | 400/403/404 |
| `PUT /api/pstack-workflow/session` | body `{ id: string, enabled: boolean }` → `await setSessionWorkflow(id, enabled)` 返回同上 status | 200 | 400/403/404/500 |
| `GET /api/pstack-workflow/version-check` | `await versionCheck()`，网络错误也返回结构化结果 | 200 `{ ok: true, ... }` 或 `{ ok: false, error, ... }` | 403；405 |

JSON body 解析实现：按块拼接并超过上限立即 413/400 并销毁剩余读取；非法 JSON 返回 400。响应统一 `content-type: application/json; charset=utf-8` 与 `referrer-policy: no-referrer`。

`sessionStatus(id)` 与 `setSessionWorkflow(id, enabled)` 由 `index.js` 提供：读取/写入会话 sidecar 记录；`setSessionWorkflow` 记录不存在时先 seed（`workflowEnabled: enabled, skillLoaded: false, playbook: null`），存在则保留其它字段并更新 `workflowEnabled`；再返回 `resolveGate` 结果。

### 8.2 `client.js` 设置区块

模块格式：`window.__ModuleLoader__.load({ id: 'dsh-pstack-workflow', factory(require) { const React = require('react'); const h = React.createElement; ... return { inject: ['slots', 'locale'], apply(ctx) { ... } }; } })`。

- 命名空间与文案：`NS = 'pstack-workflow'`；`zh`、`en` 字典（`nav`、区块标题、两项设置标签与说明、三个门禁选项、保存成功、保存失败、加载失败）。在 `apply` 中 `ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'pstack-workflow: locale')`，`const t = ctx.locale.bind(NS)`。
- 槽注册：`ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'pstack-workflow', order: 30, label: () => t('nav'), locale: NS }, SettingsSection))`。
- `SettingsSection` 组件（函数闭包使用 `t`）：
  - 状态：`settings`（null 表示加载中）、`saving`、`error`、`notice`；挂载时 `useEffect` 执行 `fetch('/api/pstack-workflow/settings', { headers: { accept: 'application/json' } })`，解析 `{ ok, settings }`，失败展示错误。
  - 控件：第一行开关（`role="switch"`、`aria-checked`）切换 `potetoDefault`；第二行三个单选按钮（`follow`/`on`/`off`）设置 `gateMode`；任何修改立即 `PUT /api/pstack-workflow/settings` 发完整 `{ potetoDefault, gateMode }`，`saving` 期间禁用控件；成功用响应的 `settings` 更新状态并显示保存提示，失败显示错误并回滚到服务端当前值（重新 GET 或保留上次成功值）。
  - 样式：行内 style 对象，颜色/字号使用 `--dsw-alias-*` 变量并带合理回退值；不导入任何 DSH 客户端包（React 通过 `require('react')` 获取）；不写到 `document.body`。
- 不注册其他槽、不做版本检查按钮、会话内开关、技能选择器或徽章（FR-5.2）。
- 设置区块为本次唯一浏览器产物；`client.js` 直接作为 `./client` 导出，无构建步骤。

## 9. 上游版本检查（4.7，FR-6）

`lib/version.js` 导出：

- `parseSemver(text)`：严格匹配 `^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$`，返回 `{ major, minor, patch, prerelease: string[] }`（预发布按 `.` 分段，含数字的段记录为数字或原字符串）；不合法返回 `null`。
- `compareSemver(a, b)`：先比较 major/minor/patch；无预发布大于有预发布；预发布段按 semver 规则逐段比较（数字段按数值，数字段小于字母段，较长者大于前缀）；返回 -1/0/1。
- `checkUpstreamVersion({ fetchImpl = globalThis.fetch, timeoutMs = 8000, url = UPSTREAM_VERSION_URL, current = PINNED_UPSTREAM, now = () => Date.now() } = {})`：
  - 用 `AbortController` 与定时器实现超时（timer 清理）；`fetchImpl(url, { headers: { accept: 'application/json' }, signal })`；
  - 非 2xx → 结构化错误；JSON 解析失败或 `version` 非字符串/非法 semver → 结构化错误；
  - 成功返回 `{ ok: true, currentVersion: current.version, currentCommit: current.commit, latestVersion, updateAvailable: compareSemver(latest, current.version) > 0, sourceUrl: url, upstreamUrl: current.source }`；
  - 任何异常/超时返回 `{ ok: false, error: message, currentVersion: current.version, currentCommit: current.commit, sourceUrl: url, upstreamUrl: current.source }`，不抛出。
- `index.js` 将该函数包装为 `versionCheck: () => checkUpstreamVersion()` 传给路由；插件启动时与构建时都不调用。

## 10. 宿主入口 `index.js`

```js
export const name = 'pstack-workflow';
export const inject = ['tools', 'skills', 'webServer', 'storageDomain'];
export async function apply(ctx) { /* 装配见下 */ }
```

装配顺序：

1. `settingsStore = createSettingsStore(resolveDshHome())`（I/O 错误直接抛出，插件启动失败）。
2. `sessionStore = await openSessionStore(ctx.storageDomain)`；`ctx.effect(() => () => sessionStore.close(), 'pstack-workflow: session-domain')`。
3. `skillDir = fileURLToPath(new URL('./dist/pstack/skills/poteto-mode', import.meta.url))`（去掉尾部斜杠）；`workerPath = path.join(skillDir, 'worker.md')`。
4. `presetOf(agent)`：`ctx.get('agentPresets')?.presetForSession?.(agent.session) ?? agent.session.header.agentPreset`；`resolveState(agent)`：读取 `sessionStore.get(session.id)` 与 `settingsStore.get()`，调用 `resolveGate(...)`，异常向上抛出（守卫侧捕获并放行）。
5. `ctx.effect(() => ctx.tools.register(createGateTool({ resolveState, writeRecord: sessionStore.put })), 'pstack-workflow: gate-tool')`。
6. `ctx.effect(() => ctx.tools.guard(exec => evaluateGuard(exec, resolveState, { skillDir })), 'pstack-workflow: gate-guard')`。
7. `const injector = createGateInjector({ resolveState, writeRecord: sessionStore.put, loadSkill, skillDir, logger: ctx.logger })`；`ctx.effect(() => ctx.on('agent/pre-step', injector), 'pstack-workflow: gate-inject')`。
8. `const routes = createRoutes({ settingsStore, sessionStatus, setSessionWorkflow, versionCheck })`；`ctx.effect(() => { const disposers = routes.map(r => ctx.webServer.register(r)); return () => { for (const d of disposers) d(); }; }, 'pstack-workflow: routes')`。
9. 不注册系统提示 section/context、命令、其他槽；不使用 `ctx.agents` 启动遍历（会话记录在 pre-step 与路由首次访问时惰性 seed）。

`sessionStatus(id)`：`agent = ctx.get('agents')?.get?.(id)`（无则无）；读记录；`resolveGate({ preset: agent ? presetOf(agent) : undefined, origin: agent?.session?.header?.origin, record, settings: settingsStore.get() })`；若既无记录也无 live agent 返回 `null`（路由 404）；否则返回 `{ sessionId, workflowEnabled, gateMode, active, playbook, skillLoaded }`。

`setSessionWorkflow(id, enabled)`：先校验 `enabled` 为布尔与 `id` 非空字符串；记录不存在时写 `{ workflowEnabled: enabled, skillLoaded: false, playbook: null }`；存在则写 `{ ...record, workflowEnabled: enabled }`；再返回 `sessionStatus(id)`（非 live 无记录时按记录返回）。

`resolveCwd(session)`：`session?.header?.cwd` 为非空字符串时使用，否则 `process.cwd()`。

## 11. 需求追踪

| 需求 | 实现位置 | 验证方式 |
| --- | --- | --- |
| FR-1.1 新建独立包与 git | 仓库根、`package.json`、`README.md`、`AGENTS.md` | 仓库文件清单；`scripts/check-manifest.mjs` 校验清单字段 |
| FR-1.2 脚本与聚合 ci | `package.json` scripts、`scripts/*`、`tests/*` | `pnpm run ci` 退出码 0（AC-1） |
| FR-1.3 不依赖全局命令 | `package.json` devDependencies + scripts | ci 在仅 node/pnpm 环境下运行；检查脚本与测试只用 `node`/`node --test`/`tsc`/`eslint` |
| FR-1.4 可安装 bundle | `package.json` exports/dsh 字段、`cordis.patch.yml`、`client.js` | `scripts/check-manifest.mjs`（构建后核对路径与字段） |
| FR-1.5 两份文档 | `README.md`、`AGENTS.md` | 文件检查与人工审查；AC-8 |
| FR-2.1 cordis 技能装配 | `cordis.patch.yml` | `check-manifest.mjs` 核对行 id、providerName、配置字段与 bundledSkillDir 表达式解析结果 |
| FR-2.2 标准 SKILL.md 目录 | `scripts/generate-skills.mjs`、`dist/pstack/skills/**` | `scripts/check-skills.mjs`（目录/清单/frontmatter） |
| FR-2.3 路径解析 | `cordis.patch.yml` bundledSkillDir 表达式 | `check-manifest.mjs` 以 `baseUrl` 模拟解析并断言目标存在 |
| FR-3.1 快照钉定、可重复生成 | `upstream/**`、`overrides/**`、`scripts/generate-skills.mjs`、`lib/upstream.js` | `check-skills.mjs` 重新生成比对；`tests/static.test.js` 常量与 lock 一致 |
| FR-3.2 核心技能完整、frontmatter | `upstream/**`、`overrides/**`、`scripts/check-skills.mjs` | `check-skills.mjs` 断言 25 技能、22 playbook、frontmatter |
| FR-3.3 适配文档 | `overrides/pstack/docs/harness/dsh.md` → `dist/pstack/docs/harness/dsh.md` | 人工审查 + `check-skills.mjs` 存在性/引用扫描 |
| FR-3.4 SKILL.md 适配与 frontmatter | `overrides/pstack/skills/poteto-mode/SKILL.md` 等 | `check-skills.mjs` 内容差异与 frontmatter；人工核对差异 |
| FR-3.5 脚本适配 | `overrides/pstack/skills/poteto-mode/scripts/**` | `check-skills.mjs` 文件存在与文本断言（不含 `~/.cursor/`、不含 `CURSOR_AUTOMATION_ID`、含 DSH sessions 路径） |
| FR-3.6 引用检查 | `scripts/check-skills.mjs` | `check-skills.mjs` 运行通过；范围外引用列表输出到日志 |
| FR-3.7 署名与差异可审查 | `upstream/pstack/LICENSE` → `dist/pstack/LICENSE`、`overrides/` 差异清单 | `check-skills.mjs` 文件存在；人工审查 overrides 清单（4.2） |
| FR-4.1 服务与接口 | `index.js`、`lib/routes.js`、`lib/gate-tool.js` | `tests/routes.test.js`、`tests/gate-tool.test.js` |
| FR-4.2 默认行为持久化 | `lib/settings.js`、`index.js` | `tests/settings.test.js` |
| FR-4.3 会话状态解析 | `lib/gate.js`、`lib/session-store.js`、`index.js` | `tests/gate.test.js`、`tests/settings.test.js` |
| FR-4.4 pre-step 注入 | `lib/injector.js`、`index.js` | `tests/injector.test.js` |
| FR-4.5 pstack_gate 工具 | `lib/gate-tool.js`、`index.js` | `tests/gate-tool.test.js` |
| FR-4.6 守卫规则 | `lib/gate.js`、`index.js` | `tests/gate.test.js` |
| FR-4.7 无检查点/系统提示注入 | 仓库无相关实现；`tests/static.test.js` 禁止出现 `systemPrompt` 调用与 checkpoint 标识 | `tests/static.test.js` |
| FR-5.1 设置区块 | `client.js`、`lib/routes.js` | `tests/client.test.js`、`tests/routes.test.js`、`check-manifest.mjs` 检查 `./client` 存在 |
| FR-5.2 不扩展 UI | `client.js` 只注册 `settings.section` | `tests/static.test.js` 检查 client.js 只有该槽注册 |
| FR-5.3 构建产物可加载 | `client.js`、`package.json` dsh.client | `check-manifest.mjs`；浏览器验证不在本次（8.1） |
| FR-6.1 版本检查接口 | `lib/version.js`、`lib/routes.js`、`index.js` | `tests/version.test.js`、`tests/routes.test.js` |
| FR-6.2 semver 与错误结构化 | `lib/version.js` | `tests/version.test.js` |
| FR-6.3 仅调用时联网、fetch 可注入 | `lib/version.js`、`index.js` | `tests/version.test.js`（假 fetch，不联网） |
| FR-6.4 不做 fork 版本检查 | 仓库无该实现 | 静态检查/人工审查 |
| FR-7.1 设置文件读写语义 | `lib/settings.js` | `tests/settings.test.js` |
| FR-7.2 并发写保护 | `lib/settings.js` 文件锁 | `tests/settings.test.js` 并发更新不丢更新、锁超时/清理 |
| FR-7.3 会话状态持久化 | `lib/session-store.js`、`index.js` | `tests/gate.test.js`/`tests/routes.test.js`（用假 store）；真实 sidecar 运行未验证 |
| FR-7.4 不读写旧插件状态 | 命名空间 D9、`lib/settings.js` 路径、sidecar 域 `pstack_workflow` | `tests/static.test.js` 禁止旧插件名称/路径；人工审查 |
| AC-1 聚合 ci 通过 | `package.json` scripts | 仓库根 `pnpm run ci` 退出码 0 |
| AC-2 核心技能完整 | `scripts/check-skills.mjs`、`dist/pstack/skills/**` | `pnpm run check:skills` |
| AC-3 快照一致可重复 | `scripts/check-skills.mjs` | 重复 `check:skills` 通过且重新生成比对无差异 |
| AC-4 清单与 patch 引用存在 | `scripts/check-manifest.mjs` | `pnpm run check:manifest` |
| AC-5 门禁纯逻辑测试 | `tests/gate.test.js`、`tests/injector.test.js`、`tests/gate-tool.test.js` | `pnpm test` |
| AC-6 设置区块与纯逻辑测试 | `tests/client.test.js`、`tests/routes.test.js`、`tests/settings.test.js`、`tests/version.test.js` | `pnpm test` + `check:manifest` |
| AC-7 无范围外/检查点/系统提示/旧代码 | `scripts/check-skills.mjs`、`tests/static.test.js` | `check:skills` + `pnpm test` |
| AC-8 两份文档与限制 | `README.md`、`AGENTS.md` | `check-manifest.mjs` 存在性 + 人工审查 |

## 12. 测试与验证设计（AC-1 至 AC-8）

`node --test tests/*.test.js`，全部离线，不访问网络（版本检查用注入的假 fetch；路由用假 req/res；注入器/工具用假 agent/session/store；客户端用假 window/React/ctx/fetch）。

| 测试文件 | 覆盖场景 |
| --- | --- |
| `tests/settings.test.js` | 默认值；`parseSettings` 严格/宽松校验（未知键、类型错误、非法 gateMode）；文件缺失→默认；损坏 JSON/字段→默认；非 ENOENT I/O 错误抛出；`updateSettingsFile` 合并写回；两个并发更新不丢更新（锁串行）；锁文件残留超时可接管；`resolveDshHome` 的 DSH_HOME 覆盖与回退；`settingsPath`；`createSettingsStore` 缓存同步读 |
| `tests/gate.test.js` | `potetoSupportsPreset`（undefined/standard/minimal/chat）；`resolveGate` 矩阵：预设不支持、子代理来源、`gateMode` 三个取值、有无记录、workflow 默认；`expectedWorkerFirstLine`；`missingWritePreconditions`（技能未加载/未申报/均已满足）；`evaluateGuard`：write/edit/apply_patch 放行与两种拒绝、subagent/subagent_fork 首行通过/首行错误/缺 prompt/尾随空白/多行、只读工具与 pstack_gate/ask_user 放行、状态读取抛错或 inactive 放行、非字符串 prompt |
| `tests/injector.test.js` | `renderPotetoSkillContent` 含 `<skill_content name="poteto-mode">` 与 skill 正文；`createPotetoSkillMessage` 的 source/role；`hasPotetoSkillMessage`；`gateContextKey` 随 playbook 变化；上下文消息 source key 与文本；`createGateInjector`：首次注入技能+上下文各一次；第二轮不重复；已有 payload 技能消息时不重复；申报后 playbook 状态变化注入新上下文；写入 skillLoaded；loadSkill 失败记日志且不阻断；状态读取失败/不合格会话原样返回；`decision.kind==='reject'` 原样返回；保留 decision 其他字段 |
| `tests/gate-tool.test.js` | 工具名/parameters（enum 含 22 playbook）/output render；status 在激活/未激活/不合格会话的输出字段；declare_playbook 门禁未激活拒绝、非法 playbook 拒绝、合法写入并返回；缺 session 报错 |
| `tests/version.test.js` | `parseSemver` 合法/非法/预发布/构建元数据；`compareSemver` 全序（主版本、次、修订、预发布与 release、数字/字母段、长度）；`checkUpstreamVersion` 成功且无更新/有更新、非 2xx、非法 JSON、非法版本、超时（假 fetch 永不 resolve 或触发 abort，短超时）、网络异常 → 结构化错误；不发起真实网络请求 |
| `tests/routes.test.js` | `isLoopbackRequest` 本地/非本地/主机名不匹配/跨站标记/Origin 不匹配；GET/PUT settings 成功、PUT 非法 body 400、超大 body、非 JSON 400、方法不允许 405、非 loopback 403；session GET/PUT 成功与 400/404；version-check 路由转发假 checker 的结构化结果；响应头与 JSON 结构 |
| `tests/client.test.js` | 用假 `window.__ModuleLoader__` 捕获模块定义，断言 `id === 'dsh-pstack-workflow'`；假 React/ctx/slots/locale 执行 `apply`：注册 locale 命名空间、`settings.section` 槽（id/order/label/locale）并返回 disposer；组件为函数且加载/展示逻辑不抛错（可用假 React 记录渲染树）；`check-manifest` 另核对 `./client` 导出指向存在的 `client.js` |
| `tests/static.test.js` | 宿主与客户端代码不含 `systemPrompt` 调用、不含检查点标识、不含旧插件名称/路径（`dsh-pstack-prive`、`pstackHome`、`pstackPotetoMode`、`pstackVersionCheck`）；`client.js` 只注册 `settings.section`；`lib/upstream.js` 与 `upstream/lock.json` 一致；`lib/playbooks.js` 22 个且与 playbook 文件名一致；`overrides` 清单文件存在；`dist/pstack/skills` 不含范围外技能 |

### 12.1 `scripts/check-manifest.mjs`

1. 解析 `package.json`：`name === 'dsh-pstack-workflow'`、`type === 'module'`、`dsh.bundle.patch` 指向文件存在、`dsh.client.platform === 'web'`、exports 每个目标在仓库中存在（`dist/pstack/skills` 目录在 `build` 后存在）、`files` 包含所有运行期目录与文件。
2. 解析 `cordis.patch.yml`（不引入 YAML 依赖：按行扫描 `- id:`、`name:`、`providerName:`、`includeDefaultRoots: false`、`watch: false`、`bundledSkillDir:` 表达式），断言行 id 为 `pstack-workflow` 与 `pstack-workflow-skills`，表达式引用的包名与按 `baseUrl = cordis.patch.yml 路径` 计算出的目标目录一致且 `dist/pstack/skills/poteto-mode/SKILL.md` 存在。
3. 断言 `locale/en.json`、`locale/zh.json` 含非空 `meta.title`、`meta.description`；`icon.svg` 存在且以 `<svg` 开头、体积 ≤ 256 KiB。
4. 断言 `README.md`、`AGENTS.md` 存在；`client.js` 含 `id: 'dsh-pstack-workflow'` 与 `settings.section`；`index.js` 含 `export async function apply`、`export const inject` 含 `tools`/`skills`/`webServer`/`storageDomain`。

### 12.2 聚合 `ci`

`pnpm run ci` = `build`（生成 dist）→ `typecheck`（`tsc --noEmit`，`allowJs`/`checkJs`，覆盖 `index.js`、`client.js`、`lib/**`、`scripts/**`、`tests/**`；含 JSDoc 注解）→ `lint`（`eslint .`，忽略 `dist/**`、`upstream/**`、`overrides/**`、`.engineering-workflow/**`、`node_modules/**`）→ `check:manifest` → `check:skills` → `test`。任一步非零退出即失败并记录首错。

## 13. 风险、未验证项与限制

- 验收为 build-only：不运行真实 DSH 会话，不验证门禁在运行态拦截工具、pre-step 注入真实生效、sidecar 真实持久化与恢复、设置区块在浏览器中的展示与保存、版本检查真实联网请求。实现所依据的宿主 API（`tools.register/guard`、`skills.get`、`agent/pre-step`、`storageDomain.open`、`webServer.register`、`settings.section` 槽、`locale.register/bind`）来自已安装 DSH 0.3.0-rc.5 源码与本机插件用法，未经本插件实跑。
- `ctx.storageDomain` 的域名校验规则（`UNIT_NAME_RE`）需在实施时确认 `pstack_workflow` 合法；如不合法则改用符合规则的等价名称并同步 NFR/D9 文档。`valueSchema` 使用带 `parse` 方法的普通对象（运行时只调用 `parse`），若宿主额外要求 zod 方法则在实施时调整并记录。
- `devDependencies` 安装需要一次 npm registry 访问；若实施时网络不可用，退化为 `node --check` + 自定义静态检查脚本，并在验收报告注明与 FR-1.2/FR-1.3 的偏差。
- 上游版本检查默认地址 `https://raw.githubusercontent.com/backnotprop/pstack/main/plugin.json` 在本次调查时从本机访问返回 503（GitHub API 返回 403 限流）；运行时调用可能返回结构化网络错误。`backnotprop/pstack` 根 `plugin.json` 与 `.cursor-plugin/plugin.json` 版本 0.15.51 已通过 codeload 压缩包确认，`main` HEAD 为 `8b6f0a1f...`。
- 门禁只拦截 `subagent`、`subagent_fork`、`write`、`edit`、`apply_patch`；`bash`、`run_code` 内的文件写入与子代理派发不被拦截，可作为绕过路径。
- `skill_required` 依赖 pre-step 注入成功并写入 sidecar；若技能提供方暂时不可用，写工具会持续被拒绝，`pstack_gate status` 显示 `skillLoaded: false`，需等技能可用后重新注入。
- 与旧插件 `dsh-pstack-prive` 同时启用存在同名技能（`poteto-mode` 等）与服务/客户端冲突；本次只做到命名空间隔离，不解决共存重复。
- 35 个范围外技能缺失导致 poteto-mode 与核心 playbook 内的部分引用悬空；本次只检查核心集合内引用完整并登记范围外引用。
- `client.js` 不引入 DSH 客户端 primitives，控件样式用行内 style 与主题变量，外观无法在本次（build-only）用浏览器核对。

## 14. 实施任务拆分（设计确认后执行，写入范围互不重叠）

| 任务 | 写入范围（相对仓库根） | 交付与检查 |
| --- | --- | --- |
| T1 仓库与清单骨架 | `package.json`、`cordis.patch.yml`、`tsconfig.json`、`eslint.config.js`、`.gitignore`、`icon.svg`、`locale/en.json`、`locale/zh.json`、`README.md`、`AGENTS.md` | git init；按 3.1/3.2 写入；`pnpm install` 装 devDependencies；后续任务可运行 |
| T2 上游快照与生成管线 | `upstream/**`、`overrides/**`、`lib/playbooks.js`、`lib/upstream.js`、`scripts/generate-skills.mjs`、`scripts/check-skills.mjs`、`dist/**` | 运行 `node scripts/generate-skills.mjs` 生成 25 技能；`node scripts/check-skills.mjs` 通过；overrides 仅 4.2 所列文件 |
| T3 纯逻辑库 | `lib/settings.js`、`lib/session-store.js`、`lib/gate.js`、`lib/injector.js`、`lib/gate-tool.js`、`lib/version.js`、`lib/routes.js` | 按第 5 至 9 节导出签名实现；`node --check` 通过；模块可被 Node 直接导入（不依赖 DSH 包） |
| T4 宿主入口 | `index.js` | 按第 10 节装配；导出 `name`、`inject`、`apply`；不引用 `systemPrompt`/旧插件命名空间 |
| T5 客户端设置区块 | `client.js` | 按 8.2 实现；无外部导入（仅 `require('react')`）；只注册 `settings.section` |
| T6 测试与清单检查 | `tests/*.test.js`、`scripts/check-manifest.mjs` | 按第 12 节覆盖全部 AC；`node --test` 通过 |
| T7 集成与验收（lead） | 文档修订（`README.md`、`AGENTS.md` 如 T1 未完善）、验收报告 | `pnpm run ci` 通过；按 AC 逐项核对并记录未验证项 |

依赖顺序：T1 先完成包清单与依赖安装；T2、T3、T5 之间无写入重叠可并行；T4 依赖 T2/T3 的导出签名（本设计已固定）；T6 依赖 T2 至 T5；T7 最后。每个任务完成后由 lead 审查 diff 并运行相应检查，再进入下一依赖任务。
