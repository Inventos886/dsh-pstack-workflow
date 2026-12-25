# pstack DSH 兼容插件（首批）需求规格说明

- 任务：pstack-dsh-rebuild
- 日期：2026-12-25
- 状态：草稿 v2（待用户确认）
- 上游来源：https://github.com/backnotprop/pstack（用户指定）
- 锚定快照：pstack 0.15.51，commit aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb（沿用旧插件 native/upstream.lock.json 中钉定、并从 cursor/plugins 的 pstack 目录取得的同一份上游内容）

## 1. 背景与目标

当前工作区用于实现 pstack skills 在 DeepSeek Harness（下称 DSH）的兼容插件。旧实现 dsh-pstack-prive 已完成过一版，本次在全新工作区从零新建一个独立插件，仅把旧插件作为行为参考，不复制其代码。

本次首批目标是“最小可安装闭环”：建立可构建、可安装的 Cordis bundle 骨架，把原版 pstack 的 poteto-mode 主技能及核心 playbook/principle 技能按 DSH 适配约定转换后，由 DSH 原生技能文件系统加载；宿主侧实现纯门禁式的 Poteto 模式控制（不复用原版的系统提示/提醒注入）、最小设置区块与上游版本检查。验收以构建与静态检查通过为准。

对齐卡（ewf-1-alignment-1、poteto-gate-align、poteto-gate-detail）的已确认结论：

| 问题 | 选择 |
| --- | --- |
| 首批范围 | 最小可安装闭环（skeleton） |
| 接入方式 | 原生技能文件系统 + cordis bundle 补丁（bundle-filesystem） |
| 与旧插件关系 | 从零新建（fresh） |
| 宿主增强 | Poteto 门禁、上游版本检查（version-check）、最小设置区块——检查点已改为首批去掉 |
| 验收方式 | 构建与静态检查通过即可（build-only） |
| Poteto 控制机制 | 纯门禁（gate_only）：不做系统提示注入，靠工具守卫、状态工具与 pre-step 状态上下文 |
| 门禁强制规则 | 子代理提示词首行校验、写文件前申报 playbook、写文件前须已加载技能（subagent_kickoff、playbook_declare、skill_required） |
| 开关与默认行为 | 设置页最小设置区块配置默认行为；默认工作流开启即门禁开启 |
| 技能加载方式 | 门禁开启时自动注入一次 poteto-mode 技能（inject_once） |
| 检查点 | 首批去掉（drop）：配置、状态机与提醒都不做 |
| 设置页范围 | 最小设置区块（minimal_section） |

## 2. 术语

- 核心技能集：指 `poteto-mode/` 目录、22 个 playbook 文件、24 个 `principle-*` 技能目录，以及 poteto-mode 的 `worker.md`、`references/`、`scripts/` 附属文件。
- 适配文档：说明 Cursor 专有名词与工具如何映射到 DSH 原生工具的文档，随包提供并被 poteto-mode 技能引用。
- Poteto 门禁：宿主侧对 Poteto 会话的工具级约束机制，包含会话状态解析、`pstack_gate` 状态工具、`ctx.tools.guard` 工具守卫与 `agent/pre-step` 注入；不依赖也不同于系统提示注入或提醒文本。
- 最小设置区块：在 DSH Web 设置页注册的一个 `settings.section` 区块，用于配置工作流默认开启与门禁默认行为。
- 旧插件：`/home/dsh/dsh-pstack-prive`（包名 `dsh-pstack-prive`）中的已有实现，仅作参考。
- 命名空间：本插件占用的 package 名、cordis 行 id、服务名、技能提供方名称、全局状态目录与 storageDomain 表名。
- Worker 首行：上游 poteto-mode 技能要求的子代理 kickoff 首行 `Read <path>/worker.md before anything else.`，其中 `<path>` 是 `poteto-mode` 技能目录的绝对路径。

## 3. 范围

### 3.1 本次包含（首批）

1. 新独立插件的工程骨架：`package.json`、构建配置、`cordis.patch.yml`、客户端入口（设置区块）、类型检查、静态检查、单元测试与生成一致性检查脚本，以及聚合 `ci` 脚本。
2. 上游快照与核心技能集：上游原文件与适配产物分开存放；转换可重复执行并有检查脚本验证一致性。
3. 核心技能集（共 25 个技能）随包注册到 DSH 原生技能文件系统，并附 DSH 适配文档。
4. Poteto 纯门禁：会话与全局状态解析、`pstack_gate` 状态工具、三条工具守卫规则、门禁激活时的技能与状态上下文注入。
5. 最小设置区块：DSH Web 设置页内的 pstack 区块，配置 Poteto 工作流默认开关与门禁默认行为。
6. 上游版本检查：host 服务与远程接口，比较钉定版本与 backnotprop/pstack 最新版本。
7. 项目文档：README（用户向）与 AGENTS.md（AI 向）。

### 3.2 本次不包含

1. 除核心技能集外的其余 35 个 pstack 技能（包括 architect、arena、swarm、interrogate、recall、unslop、no-comments、no-prose、blast-radius、show-me-your-work、automate-me、setup-pstack、figure-it-out、technical-writing、benchmark-checklist、control-ui、control-cli、deslop、tdd、why、how 等），以及 `agents/`（poteto-agent、comment-sicko）、docs 指南、vendored 的 cursor-team-kit 技能、authored 技能。
2. 检查点功能：配置（contextPercent/triggerTurns/repeatTurns）、状态机、持久化与提醒注入全部不做。
3. 系统提示注入与提醒注入：不使用 `systemPrompt.section` 或 `systemPrompt.context` 注入 poteto-mode 技能或提醒文本。
4. 旧插件的其余能力：旧日志迁移维护、Agent Teams 设置、角色模型配置、子代理预设、手动技能选择器、推荐插件页、徽章、完整设置页、中英文全量文案。
5. 与旧插件同时启用时的共存兼容（见 8.3 已知限制）。
6. 真实 DSH 会话中的运行时验证（用户已选择 build-only 验收）。
7. 新增、改写或翻译上游技能语义（除 DSH 适配必需的替换外，保持上游文本）。

### 3.3 核心技能集明细

- `poteto-mode/`：`SKILL.md`、`worker.md`、`playbooks/` 下 22 个文件、`references/`（bugbot-triage.md）、`scripts/`（bootstrap.ts、package.json、bun.lock、worktree-audit.sh、watch-pr/*）。
- 22 个 playbook：authoring-a-skill、autonomous-run、autopilot-full、autopilot-stack、babysit、bug-fix、eval、feature、hillclimb、investigation、multi-phase-plan、opening-a-pr、pause-safely、perf-issue、prototype、refactoring、runtime-forensics、session-pickup、shipping、trace-forensics、visual-parity、worktree-cleanup。
- 24 个 principle 技能：attack-the-premise、boundary-discipline、build-the-lever、encode-lessons-in-structure、exhaust-the-design-space、experience-first、explain-the-number、fix-root-causes、foundational-thinking、guard-the-context-window、laziness-protocol、make-operations-idempotent、migrate-callers-then-delete-legacy-apis、minimize-reader-load、model-the-domain、never-block-on-the-human、outcome-oriented-execution、prove-it-works、redesign-from-first-principles、separate-before-serializing-shared-state、sequence-verifiable-units、subtract-before-you-add、test-behavior-not-implementation、type-system-discipline。
- 不包含的其他技能在 poteto-mode 内的引用（如 `../swarm/SKILL.md`、`../architect/SKILL.md`、`../benchmark-checklist/SKILL.md` 等）属于已知未解析引用，在已知限制中列出，不阻塞本次验收。

## 4. 功能需求

### FR-1 工程骨架与构建

- FR-1.1 在当前工作区新建独立包并建立 git 仓库；不复制旧插件源码。包名、入口导出、目录布局由设计文档确定，但必须与旧插件命名空间不同（见 NFR-5）。
- FR-1.2 提供离线可重复执行（不访问网络）的脚本：安装、构建、类型检查、静态检查（格式与 lint）、单元测试、生成一致性检查，以及聚合 `ci` 脚本；聚合 `ci` 按顺序运行上述检查并全量通过。
- FR-1.3 构建/检查只调用包内 devDependencies 提供的命令（当前环境全局只有 node v24.21.0、pnpm 11.21.0、npm，没有全局 `vp`），不依赖未声明的全局命令。
- FR-1.4 构建产物能作为 DSH 0.3.0-rc.5 的 Cordis bundle 安装：`package.json` 声明 `dsh.bundle.patch` 与 `dsh.client`，exports 指向实际存在的构建产物；`cordis.patch.yml` 可被解析并引用包内实际路径。
- FR-1.5 仓库按项目约定提供 README（用户向）与 AGENTS.md（AI 向），同一事实只维护一处。

### FR-2 DSH 原生技能文件系统接入

- FR-2.1 根 `cordis.patch.yml` 装配本插件入口、客户端模块与 `@deepseek-ai/dsh-skill-filesystem` 技能提供方；技能提供方以 `bundledSkillDir` 指向构建产物中的随包技能目录，设置 `includeDefaultRoots: false`、`watch: false`。
- FR-2.2 技能只通过标准 SKILL.md 目录结构被 DSH 原生技能目录、skill 工具发现、加载和触发；不另建客户端技能目录或自定义加载器。
- FR-2.3 `bundledSkillDir` 路径解析与旧插件一致地基于本包 `package.json` 定位，安装位置变化时仍能指向随包技能树。

### FR-3 技能内容与 DSH 适配

- FR-3.1 上游快照钉定 pstack 0.15.51 与对应 commit（见文首）；快照文件与适配产物分目录存放，转换脚本可重复执行且结果确定；生成一致性检查能检出产物与快照/规则的漂移并以非零退出。
- FR-3.2 核心技能集全部文件存在于随包技能树中，文件清单可枚举并与 3.3 清单核对；所有 SKILL.md 的 frontmatter 可解析、`name` 与目录名一致。
- FR-3.3 适配文档随包提供，路径与 SKILL.md 中的引用一致；内容至少覆盖：子代理工具（`subagent`/`subagent_fork`）与 worker 约定、提问工具（`ask_user`）、til 工具、skill 调用、模型路由受 DSH 宿主授权门限制时的行为说明、Cursor 云代理/项目/Bugbot/Babysit 等 Cursor 专属能力的替代或跳过说明。
- FR-3.4 `poteto-mode/SKILL.md` 中需要 DSH 适配的引用（工具名、子代理提示、脚本路径等）与适配文档一致；保留上游 frontmatter 字段（含 `disable-model-invocation` 等）；DSH 不解析的展示类字段可保留但不要求生效。
- FR-3.5 随包脚本的 DSH 适配：`scripts/worktree-audit.sh` 改为读取 DSH 会话日志目录（`${DSH_HOME:-~/.dsh}` 下，具体路径以设计为准）而非 Cursor transcripts；`scripts/watch-pr/` 中依赖 Cursor Bugbot 的判定改为普通评审线程处理或明确跳过。
- FR-3.6 检查脚本校验核心技能集内部引用：目标在核心技能集内的相对引用必须存在；指向范围外技能的引用列入已知限制清单，不因范围外技能缺失而使检查失败。
- FR-3.7 保留上游 NOTICE/LICENSE 署名与 MIT 许可声明；适配产物中记录相对上游的每一处改动，可逐项审查（差异文件或转换规则说明）。

### FR-4 Poteto 纯门禁

- FR-4.1 提供 host 侧服务与远程接口：读取/修改全局设置（工作流默认开关 `potetoDefault`、门禁默认行为 `gateMode`）；读取/修改单会话工作流开关；查询某会话的门禁状态（是否激活、当前声明的 playbook、技能是否已加载、未满足的守卫前置条件）。不提供系统提示注入接口。
- FR-4.2 全局默认行为与设置页对应：`potetoDefault` 为布尔值；`gateMode` 取 `follow`（默认，工作流开启即门禁开启）、`on`（门禁始终开启）、`off`（门禁始终关闭）。全局设置持久化在 `$DSH_HOME` 下本插件状态目录，为本插件创建的所有会话提供默认值。
- FR-4.3 会话状态解析规则：新建且支持 Poteto 的主会话（非子代理来源）在首次需要时把当前全局默认补存为会话级工作流选择，此后修改全局默认不影响已有会话；子代理来源会话不激活门禁；当前会话预设不支持时门禁视为关闭且拒绝开启（预设门槛规则沿用旧插件：`minimal`、`chat` 不支持，其余支持）。
- FR-4.4 门禁激活时的 pre-step 注入：门禁激活后（尚未注入过时）在本轮请求前通过 `agent/pre-step` 注入一次 `poteto-mode` 技能内容消息（采用 DSH 技能调用消息的规范格式，记录为已加载）以及一条简短的 gate 状态上下文（说明门禁已开启、可用 `pstack_gate` 动作、当前申报状态与守卫前置条件）；同一会话已注入过则不重复注入；声明 playbook 后按需注入一次状态变化提示。不向系统提示注入任何文本。
- FR-4.5 注册模型可调用的 `pstack_gate` 工具（host 侧 `ctx.tools.register`），至少支持动作：`status`（返回当前门禁状态、已申报 playbook、已加载技能与未满足的前置条件）；`declare_playbook`（申报当前所选 playbook，名称必须为 22 个 playbook 之一，写入会话门禁状态）。工具调用只修改本插件的门禁状态，不执行业务动作。
- FR-4.6 工具守卫规则（host 侧 `ctx.tools.guard`），仅当门禁对当前会话激活时生效：
  - 规则 subagent_kickoff：拦截 `subagent` 与 `subagent_fork`；其 `prompt` 参数的首行必须精确等于 `Read <poteto-mode 技能目录绝对路径>/worker.md before anything else.`（路径由本包随包技能目录解析）；不满足时拒绝并给出要求的准确首行。
  - 规则 playbook_declare：拦截 `write`、`edit`、`apply_patch`；调用前会话必须已通过 `pstack_gate` 的 `declare_playbook` 申报合法 playbook，否则拒绝并提示先调用 `pstack_gate` 申报。
  - 规则 skill_required：拦截 `write`、`edit`、`apply_patch`；调用前 `poteto-mode` 技能必须已在本会话加载（由 FR-4.4 注入或历史已加载），否则拒绝并提示加载技能。
  - 守卫读取门禁状态失败或状态非法时放行，避免门禁自身故障阻断会话；`pstack_gate` 与 `ask_user` 等提问/状态工具不被拦截。
  - 守卫只拦截上述工具调用；`bash`、`run_code` 内的文件写入不被拦截，作为已知限制写入文档（与 engineering-workflow-gate 相同边界）。
- FR-4.7 删除检查点与提醒功能：不实现上下文百分比、回合阈值、重复提醒、压缩重置或提醒文本注入。

### FR-5 最小设置区块

- FR-5.1 提供客户端模块（`dsh.client`，Web 平台），通过 `settings.section` 槽注册一个 pstack 设置区块，展示并修改 FR-4.2 的两项全局设置：工作流默认开关与门禁默认行为；控件文案至少覆盖中文，数据经远程接口读取与保存，保存后返回更新结果。
- FR-5.2 设置区块为本次唯一的客户端 UI 范围：不做手动技能选择器、推荐插件页、徽章、完整设置页或会话内开关。
- FR-5.3 设置区块构建产出可被 DSH 客户端加载；本次验收只做构建与静态检查，不做浏览器交互验证。

### FR-6 上游版本检查

- FR-6.1 提供 host 侧服务与远程接口，比较本包钉定的上游 pstack 版本/commit 与上游来源（backnotprop/pstack）的最新版本，返回结构化结果：是否有更新、当前版本、上游版本、来源链接、错误信息。
- FR-6.2 版本比较按语义化版本规则处理（含预发布版本）；非法版本、网络失败、非 2xx 响应、超时都返回结构化错误，不崩溃、不改变本地状态。
- FR-6.3 版本检查只在被调用时发起网络请求，启动时与构建时均不联网；请求超时可配置，网络客户端可注入以便单元测试。
- FR-6.4 本次不做 fork 仓库自身版本检查（新项目尚无可比较的远端版本），只做上游 pstack 技能版本检查。

### FR-7 设置持久化与命名空间

- FR-7.1 全局设置文件位于 `$DSH_HOME`（未设置时 `~/.dsh`）下本插件的状态目录；文件缺失时视为全新安装并使用默认值；文件内容损坏时回落到默认值，但其他 I/O 错误必须向上暴露，不得静默覆盖用户数据。
- FR-7.2 设置写入使用文件锁或等价并发保护，保证多个 profile 并发修改同一 `$DSH_HOME` 时不会互相丢更新。
- FR-7.3 门禁会话状态与技能加载标记按会话保存（优先使用 DSH `sessionProjections` 或会话 sidecar；选择在设计文档确定），刷新与重开会话后状态可恢复或按当前默认值重新解析。
- FR-7.4 不读取、不写入旧插件 `$DSH_HOME/pstack/` 下的数据或其 storageDomain 表。

## 5. 非功能需求

- NFR-1 构建、静态检查、单元测试可离线重复执行；仅 FR-6 版本检查在调用时联网。
- NFR-2 只使用 DSH 0.3.0-rc.5 已发布的包与公开接口（如 `@deepseek-ai/cordis`、`@deepseek-ai/dsh-*` 的公开导出），不依赖宿主私有实现。
- NFR-3 技能文本尽量保持上游原文，除 DSH 适配必需的替换外不改写；所有替换可审查。
- NFR-4 门禁规则与状态工具不阻塞只读工具（如 read/glob/grep）与提问工具；守卫失败时放行。
- NFR-5 与旧插件命名空间隔离：package 名、cordis 行 id、服务名、技能提供方名、全局状态目录、storageDomain 表名均不得与旧插件相同（旧插件已占用：`dsh-pstack-prive`、`pstack`、`pstack-skills`、`pstack-vendored-skills`、`pstack-authored-skills`、`pstack-poteto-toggle`、`pstack-version-check`、`pstackHome`、`pstackPotetoMode`、`pstackVersionCheck`、技能提供方 `pstack`/`pstack-vendored`/`pstack-authored`、状态目录 `$DSH_HOME/pstack/`）。
- NFR-6 代码与文档遵循仓库约定：README 面向用户，AGENTS.md 面向 AI，事实单一来源。

## 6. 假设与设计阶段待定项

已按对齐卡确认，不构成隐含假设：范围、接入方式、新建关系、纯门禁机制与三条守卫规则、设置页最小区块、检查点去除、验收方式。

以下属于实现方式细节，在设计文档中确定并提交确认，不在需求阶段锁定：

- 包名、仓库目录布局与构建工具选择（须满足 FR-1.3 离线可重复）。
- cordis 行 id、服务名、技能提供方名、全局状态目录名、storageDomain 表名（须满足 NFR-5）。
- 技能树在构建产物中的具体路径、适配文档的引用路径。
- `pstack_gate` 工具、远程接口的具体参数结构；门禁会话状态的存储方式（投影或 sidecar）、状态机字段与 pre-step 注入去重标记。
- `worktree-audit.sh` 读取的 DSH 会话日志具体路径。
- 设置区块的客户端实现技术与构建产物路径（须满足 FR-1.4、FR-5.3）。

## 7. 验收标准

用户选择 build-only：以构建与静态检查通过为验收，不要求真实会话运行验证。

| 编号 | 验收标准 | 判定方式 |
| --- | --- | --- |
| AC-1 | 构建、类型检查、静态检查、单元测试、生成一致性检查的聚合 `ci` 全部通过 | 在仓库根执行聚合 `ci` 脚本，退出码 0，记录输出 |
| AC-2 | 核心技能集 25 个技能及其文件完整，frontmatter 合法、name 与目录一致 | 生成检查脚本/测试核对文件清单与 frontmatter，失败时非零退出 |
| AC-3 | 上游快照与适配产物一致、转换可重复 | 重复执行生成后无未提交差异；一致性检查通过 |
| AC-4 | `cordis.patch.yml` 可解析，引用的入口、客户端模块与随包技能目录在构建产物中实际存在；package exports 与 `dsh.client` 指向实际产物 | 构建后执行解析检查脚本，核对路径存在 |
| AC-5 | 门禁纯逻辑与守卫规则有单元测试覆盖：门禁状态解析（预设门槛、默认补存、工作流/门禁默认组合）、subagent_kickoff 首行通过/拒绝（缺 prompt、首行错误、路径错误）、playbook_declare 拒绝/通过（未申报、非法名称、合法名称）、skill_required 拒绝/通过、守卫失败放行、`pstack_gate` 动作校验、技能消息格式与注入去重 | 单元测试运行通过并覆盖上述场景 |
| AC-6 | 设置区块注册代码与客户端构建产物存在；版本比较、配置解析损坏回落、设置持久化并发保护有单元测试覆盖 | 构建检查 + 单元测试通过 |
| AC-7 | 未引入范围外技能、检查点代码、系统提示注入或旧插件代码副本 | 仓库文件清单检查 + 生成检查 |
| AC-8 | README 与 AGENTS.md 存在且说明构建、测试命令和已知限制 | 文件检查 + 文档链接/命令核对 |

## 8. 未验证项与已知限制

### 8.1 本次不验证

- 真实 DSH 会话中技能出现在技能目录、被模型读取并触发（build-only 验收）。
- 门禁在运行态 DSH 中拦截工具、注入技能与状态上下文、恢复会话状态的实际效果；本次只以类型检查、代码审查与单元测试覆盖纯逻辑。
- 设置区块在浏览器中的展示与保存交互；版本检查真实联网请求。

### 8.2 Cursor 能力在 DSH 无直接等价的功能

- 按角色为子代理选择不同模型路由：受 DSH 宿主授权门限制，默认继承父会话路由。
- 子代理中断工具、只读沙箱子代理预设。
- Cursor 云代理、Cursor Projects、Bugbot 自动启动、内联视频播放。
- 这些能力在适配文档中写出替代或跳过说明，不阻断本次范围。

### 8.3 已知限制

- 门禁只拦截 `subagent`、`subagent_fork`、`write`、`edit`、`apply_patch`；`bash`、`run_code` 内的文件写入与子代理派发不被拦截，可作为绕过路径（与 engineering-workflow-gate 相同边界）。
- 门禁是工具级约束，不能约束正文措辞、推理过程与未守卫的工具行为；Poteto 模式其他非强制规则仍只存在于技能文本中。
- `skill_required` 依赖 FR-4.4 注入的技能消息被识别为已加载；注入发生在门禁激活的 pre-step，因此正常流程下工具守卫的该项检查是在技能注入后生效的兜底检查。
- 与旧插件 `dsh-pstack-prive` 同时启用会产生技能重名（同名 poteto-mode 等）与服务/注入冲突；本次要求命名空间隔离但技能名相同，共存不在本次解决。
- 35 个范围外技能缺失会使 poteto-mode 及核心 playbook 内的部分引用（如 swarm、architect、interrogate、signal、deslop、control-ui、control-cli 等）悬空，本次只保证核心技能集内部引用完整并登记范围外引用。
- 无会话内开关 UI；工作流与门禁的全局默认通过设置区块配置，会话级覆盖只通过 host/远程接口。
- 上游来源 backnotprop/pstack 在本次调查时 raw 文件拉取返回 503，快照沿用旧插件已钉定的 0.15.51 内容；后续版本升级需更新快照并重跑生成与检查。
