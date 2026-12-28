# dsh-pstack-workflow

pstack skills 在 DeepSeek Harness（DSH）的兼容插件。随包提供 pstack 0.15.51 的原生技能集（`poteto-mode` 主技能、22 个 playbook、24 个 `principle-*` 技能和其余 35 个 pstack 原生技能，共 60 个技能，另有 `worker.md` 与适配脚本），以及 pstack 引用的 3 个 Cursor Team Kit 技能（`deslop`、`control-ui`、`control-cli`），共 63 个技能，并用工具级门禁控制 Poteto 会话，而不只是向提示词注入提醒。

## 版本与适用环境

- 当前版本：`0.1.2`
- 适用 DSH 版本：`0.4.0`（`package.json` 的 `engines.dsh` 为 `^0.4.0-rc.1`，覆盖 0.4.0-rc.1、0.4.0 稳定版及后续 0.4.x）
- 运行环境：Node.js >= 20

## 功能

- **原生技能接入**：`cordis.patch.yml` 插入本插件与 `dsh-skill-filesystem` 技能提供方 `pstack-workflow`，技能目录为包内 `dist/pstack/skills`（60 个 pstack 原生技能与 3 个随包的 Cursor Team Kit 技能，共 63 个）。DSH 适配说明在 `dist/pstack/docs/harness/dsh.md`，技能文本的 DSH 适配覆盖写在 `overrides/pstack/`。
- **Poteto 纯门禁**：全局设置在 `$DSH_HOME/pstack-workflow/settings.json`，会话状态在 DSH sidecar 域 `pstack_workflow` 的表 `sessions`。门禁对非子代理、预设不是 `minimal`/`chat` 的会话生效，激活条件为 `gateMode=on`，或 `gateMode=follow` 且会话工作流开启。激活后：
  - `agent/pre-step` 仅在缺少可见记录时补注入，不向系统提示注入任何文本：门禁激活后首次 step 注入一条 `poteto-mode` 技能消息；仅在技能消息从会话可见历史（`surface.nodes`）被裁剪后，下一个 step 才会重新注入一次。门禁状态上下文按当前 playbook 键（未申报为 `-`）在可见历史中去重，每个键至多注入一次；申报或切换 playbook 后注入一次新键上下文，切回已注入过的键不重复注入；
  - `skill_required`：`write`/`edit`/`apply_patch` 前 `poteto-mode` 技能必须已加载；
  - `playbook_declare`：同一批写入工具调用前，必须先通过 `pstack_gate` 的 `declare_playbook` 动作申报 22 个 playbook 之一；
  - `subagent_kickoff`：`subagent`/`subagent_fork` 的 `prompt` 首行必须精确等于 `Read <poteto-mode 技能目录>/worker.md before anything else.`。
- **`pstack_gate` 工具**：`action=status` 查看门禁状态、当前 playbook、技能加载状态与未满足的前置条件；`action=declare_playbook` 申报当前 playbook。
- **设置区块**：DSH 设置页新增“pstack 工作流”区块，配置“新会话默认开启工作流”（`potetoDefault`，默认 `false`）与“门禁默认行为”（`gateMode`：`follow` 默认 / `on` / `off`）。
- **会话标签页“pstack 状态”**：在会话顶部标签栏（受标签栏宽度预算限制时可能收入“…”更多菜单，具体位置由 DSH 标准布局决定）打开“pstack 状态”/“pstack status”标签页，只读展示当前会话的工作流是否激活、会话工作流开关、门禁模式（跟随会话工作流/始终开启/始终关闭）与门禁是否生效、`poteto-mode` 技能是否已加载，以及当前 playbook（未申报时显示“未申报”）。打开标签页时读取会话状态，之后跟随当前会话的持久事件实时刷新（忽略流式输出的瞬时片段，不逐片请求），不使用定时轮询；无记录或未启用时正常显示对应提示，读取失败时显示“读取会话状态失败”与错误详情，并提供“重试”。刷新时机的限制见“范围与限制”。
- **上游版本检查**：对比钉定版本与 `backnotprop/pstack` 的 `main` 分支，网络或解析失败返回结构化错误。
- **HTTP 接口**（仅本机回环同源请求）：`GET/PUT /api/pstack-workflow/settings`、`GET/PUT /api/pstack-workflow/session`、`GET /api/pstack-workflow/version-check`。

## 安装

本包是 DSH 插件组合包（bundle，包名 `dsh-pstack-workflow`），需要安装到 DSH 的 profile 中。安装会执行插件代码并影响该 profile 的全部会话；未开启 Full 权限时，DSH 会先请求批准。

### 从 npm 安装（推荐）

本包已发布到 npm（包名 `dsh-pstack-workflow`，当前版本 0.1.2）：

- 在 DSH 侧边栏打开“插件”页，点击“添加插件”，输入 `dsh-pstack-workflow`，确认后选择启用；
- 或在会话中由主代理执行 `plugin_manager({ action: 'install_bundle', target: 'dsh-pstack-workflow' })`；
- 或使用命令行：`dsh plugin --profile web add dsh-pstack-workflow`（把 `web` 换成实际使用的 profile 名）。

npm 包已包含预构建的 `dist/`，安装时不需要运行构建脚本。

### 从 GitHub Release 安装（tarball）

0.1.2 的发布包是 Release 附件 `dsh-pstack-workflow-0.1.2.tgz`：

- 在 DSH 侧边栏打开“插件”页，点击“添加插件”，输入 `https://github.com/Inventos886/dsh-pstack-workflow/releases/download/v0.1.2/dsh-pstack-workflow-0.1.2.tgz`（或先下载该附件，再输入其绝对路径）；
- 或在会话中由主代理执行 `plugin_manager({ action: 'install_bundle', target: '<tarball URL 或绝对路径>' })`；
- 或使用命令行：`dsh plugin --profile web add ./dsh-pstack-workflow-0.1.2.tgz`（把 `web` 换成实际使用的 profile 名）。

### 从 Git 仓库安装

```sh
dsh plugin --profile web add github:Inventos886/dsh-pstack-workflow#v0.1.2
```

“添加插件”与 `plugin_manager` 的 `install_bundle` 接受同一 spec。`dist/` 已随仓库提交，安装时不需要运行构建脚本；建议固定到 tag 或 commit，避免后续推送改变实际运行内容。

### 从本地源码目录安装

1. 克隆仓库：`git clone git@github.com:Inventos886/dsh-pstack-workflow.git`。
2. 在“添加插件”中输入该目录的绝对路径，或执行 `plugin_manager({ action: 'install_bundle', target: '/absolute/path/to/dsh-pstack-workflow' })`，或执行 `dsh plugin --profile web add /absolute/path/to/dsh-pstack-workflow`。

### 启用与卸载

安装完成后确认“插件”页中的组合包 `dsh-pstack-workflow` 已启用；profile 未开启 HMR 时需重启 DSH 生效。启用后设置页出现“pstack 工作流”区块，会话顶部标签栏出现“pstack 状态”标签页，模型可调用 `pstack_gate`。卸载执行 `dsh plugin --profile web remove dsh-pstack-workflow`，或在“插件”页移除。

构建、类型检查、静态检查与测试命令见 [AGENTS.md](AGENTS.md)。

## 使用

1. 打开 DSH 设置页的“pstack 工作流”区块，按需打开“新会话默认开启工作流”或调整门禁默认行为。
2. 新建或继续会话后，门禁按上述条件生效；模型可调用 `pstack_gate` 查询状态与申报 playbook。
3. 单个会话的工作流开关可通过 `PUT /api/pstack-workflow/session`（body：`{ id, enabled }`）设置，不提供会话内开关控件；打开会话顶部标签栏中的“pstack 状态”标签页（或从“…”更多菜单进入）可只读查看当前会话状态。

## 范围与限制

- 随包包含 pstack 原生 60 个技能与 pstack 引用的 3 个 Cursor Team Kit 技能（`deslop`、`control-ui`、`control-cli`），共 63 个技能。pstack 上游的 `agents/` 与 `docs/guide/` 不在范围内，`poteto-help` 对指南内容给出上游公开地址；旧插件 `dsh-pstack-prive` 的其他额外技能（如 `domain-modeling`、`writing-for-agents` 等）不随包。Cursor 专属能力（云代理、Projects、Bugbot、内联视频、子代理中断、只读沙箱、按角色模型路由）按 `dist/pstack/docs/harness/dsh.md` 的映射处理。
- 不含检查点功能、系统提示注入、会话内开关（“pstack 状态”标签页仅只读展示）、手动技能选择器、徽章或完整设置页。
- “pstack 状态”标签页排在现有会话标签之后；是否直接显示在标签栏或收入“…”更多菜单由 DSH 标签栏宽度预算与固定规则决定，本插件不强制，也不修改 DSH 本体。
- “pstack 状态”标签页仅在打开时读取一次，并在当前会话的持久事件变化时刷新，不轮询；流式输出产生的瞬时片段不触发刷新，也不会逐片请求状态接口。全局设置变更（设置页修改 `gateMode`/`potetoDefault`）不会产生会话事件，因此要等下一次会话事件到达或重新打开标签页后才刷新。读取失败时显示“读取会话状态失败”与错误详情，并可用“重试”再次读取。`active` 由宿主计算，标签页只展示会话状态接口的结果。
- 门禁只拦截 `write`、`edit`、`apply_patch`、`subagent`、`subagent_fork`；`bash`、`run_code` 内的文件写入与派发不被拦截。门禁不约束正文措辞与推理。
- 若 `poteto-mode` 技能提供方不可用，`skill_required` 会持续拒绝写入，直到技能可用且被注入。
- 与旧插件 `dsh-pstack-prive` 同时启用会出现同名技能与服务冲突，本次未解决共存。
- 本版自动化验证范围为构建、类型检查、静态检查与离线测试（使用假对象，不发起真实网络请求、不运行真实 DSH 会话）；真实 DSH Web 页面中的标签页显示与真实上游网络请求不在离线测试覆盖范围内。
- 上游版本检查的默认地址 `https://raw.githubusercontent.com/backnotprop/pstack/main/plugin.json` 在开发机曾返回 503，运行时可能返回结构化网络错误。

## 署名

本项目自身代码与 DSH 适配内容按 MIT 协议发布，见根目录 [LICENSE](LICENSE)。随包技能内容来自 pstack 0.15.51（MIT，原作者 Lauren Tan），原许可与 `plugin.json` 随包放在 `dist/pstack/LICENSE`、`dist/pstack/plugin.json`。随包还包含 Cursor Team Kit 的 `deslop`、`control-ui`、`control-cli` 三个技能（MIT，Copyright (c) 2026 Cursor，来源 `cursor/plugins` 提交 `ca782ed8b3c2c521cead8e1720d55c3a5dbf2347`），原许可放在 `dist/pstack/cursor-team-kit/LICENSE`，钉定记录在 `dist/pstack/cursor-team-kit/lock.json`。DSH 适配文档与插件实现为本项目新编写。
