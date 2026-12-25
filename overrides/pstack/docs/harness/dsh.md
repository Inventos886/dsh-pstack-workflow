# DeepSeek Harness 中的 pstack

pstack 技能文本使用 Cursor 名称。在 DeepSeek Harness（DSH）中，按以下表格映射每个 Cursor 名称。`<pstack>` 是包含 `skills/` 与 `docs/` 的目录。

每个映射条目的用法：

- 列为 DSH 工具：直接调用它。
- 通过其他工具管理：按该工具自身的说明取得对应能力。
- 没有 DSH 等价物：按条目里的替代或跳过说明处理。不要把已跳过的 Cursor 特性当作可用功能重试。

本包打包了全部 60 个上游 pstack 技能：`poteto-mode`、24 个 `principle-*` 技能、其余 pstack 工作流技能，以及 `poteto-mode` 的 `worker.md`、`playbooks/`、`references/` 与 `scripts/`；另随包附带 pstack 引用的 3 个 Cursor Team Kit 技能（`deslop`、`control-ui`、`control-cli`，来自 `cursor/plugins` 的 `cursor-team-kit`，MIT 许可），并附带本适配文档、上游 LICENSE/plugin.json 与 Cursor Team Kit LICENSE。上游的 `agents/` 目录与 `docs/guide/` 页面不随包；用户索要这些文件时，给出 `https://github.com/cursor/plugins/blob/main/pstack/` 加对应路径的公开地址。`signal` 不在随包技能内，pstack 当前文本也未把它作为技能引用。

## 工具

| Cursor | DeepSeek Harness |
| --- | --- |
| `Task` | `subagent` 启动一个全新子代理并立即返回其名称；`subagent_fork` 则用当前对话作为子代理的初始上下文。把任务放在 `prompt`，简短标签放在 `description`。子代理在调用方工作目录启动；未传 `agent_preset` 时继承主会话的预设。`prompt` 的第一行必须是 `Read <path>/worker.md before anything else.`，其中 `<path>` 是 `poteto-mode` 技能目录的绝对路径。 |
| `AskQuestion` | `ask_user` 向用户发送问题卡。在子会话中，把问题放在子代理的结果里，让父代理发问。若会话只暴露原生 `ask_user_question` 工具，则按该工具自己的 schema 使用；若没有可用的提问工具，用纯文本提问并说明无法发卡片。 |
| 打开待办列表，或把步骤复制到待办工具 | `todo_write` 整体替换列表；状态为 `pending`、`in_progress`、`completed`，没有 `skipped`。跳过的步骤仍保持可见，写为 `skip: <reason> - <step>` 并标记为 `completed`。当会话暴露 DSH Timeline 插件时，它提供 `timeline_tree`、`timeline_tasks`、`timeline_pull`、`timeline_read`、`timeline_reply` 用于持久任务树；把它们与 `todo_write` 一同视为 timeline/待办工具集。两者都不可用时，把清单留在回复里。 |
| 运行另一个 pstack 技能（`/name` 或“**name** 技能”） | `skill` 按精确名称加载目录中的技能。带 `disable-model-invocation: true` 的技能对 `skill` 隐藏，需用 `read` 读取 `<pstack>/skills/<name>/SKILL.md`。用户发出 `/name` 手势时会直接注入该技能，不要再调 `skill`。所有随包技能（60 个 pstack 技能与 3 个 Cursor Team Kit 技能）都在 `<pstack>/skills/` 下；目录中不存在的技能不要编造内容。 |
| `Grep`、`Glob` | `grep` 与 `glob` 是 DSH 原生工具，`grep` 接受 ripgrep 语法。只有两者都不可用时才用 `bash` 调 `rg`。 |

## 随包的 Cursor Team Kit 技能

pstack 文本引用的 3 个 Cursor Team Kit 技能已随包放在 `<pstack>/skills/`，与 pstack 技能一样用原生 `skill` 按精确名称加载：

- `deslop`：清理提交前 diff 中的代码 slop；`unslop` 只处理 prose。
- `control-ui`：为本地 Web、IDE 或 Electron UI 搭建浏览器/CDP harness，用于界面验证、截图与性能分析。
- `control-cli`：为交互式 CLI/TUI 搭建本地 harness，用于终端流程验证、性能分析与演示录制。

它们的浏览器、Playwright、tmux 或 PTY 依赖写在其自身 `SKILL.md` 中；按当前环境已有工具选用，不要仅为此新增项目依赖。

## 子代理启动与子代理字段

每次子代理启动，无论 pstack 称之为 Task 子代理还是 Project worker，`prompt` 都必须以这一精确行开头：

`Read <path>/worker.md before anything else.`

其中 `<path>` 是包含 `worker.md` 的 `poteto-mode` 技能目录绝对路径。启动提示的其余部分只写目标和任务。本包的 Poteto 门禁激活时，若首行不完全匹配，`subagent` 与 `subagent_fork` 会被拒绝。

| Cursor | DeepSeek Harness |
| --- | --- |
| `subagent_type: generalPurpose` | 没有该参数。调用 `subagent`，把任务写在 `prompt`。 |
| `poteto-agent`、`comment-sicko` | 未安装 pstack 或原生预设，本包也不随包代理角色文件。把角色及其约束直接写进 `prompt`。 |
| 代理文件中的 `model:` 行 | 它写的是 Cursor slug，而 DSH 没有 pstack 角色表。省略路由参数，子代理继承父会话的路由。 |
| `readonly: true` | 没有参数能强制只读。把“不要编辑文件”写进 `prompt`，依赖会话权限模式，事后用 `git status` 检查。提示文本是唯一约束。 |
| `readonly: false` | 省略即可；在会话权限模式下子代理可以写入。 |
| `environment: "cloud"` | 没有云代理。有 `enter_worktree` 之类工作树工具时，进入本地工作树并在那里工作；否则写跳过行。 |
| `environment: "local"` | 省略该参数。本地子代理在 DSH 主机上调用方的工作目录启动。 |
| `cloud_base_branch: <b>` | 没有该参数。把 `<b>` 传给 `enter_worktree.from`；否则告知子代理先检出 `<b>`。 |
| `run_in_background: true` | 省略它。`subagent` 立即返回名称并在完成时通知；没有后台标志。 |
| `resume` | 用 `send_message`，`agent` 传入 `list_agents` 给出的子代理名称或其会话 id。运行中的子代理在下一步收到消息；空闲的子代理被恢复。`interrupt_agent` 只在宿主暴露时可用，接受同样的 `agent` 参数；内置预设可能不开放它，此时模型无法中断运行中的子代理。只有旧子代理永久停止后才启动新的 `subagent`。 |
| `file_attachments` | 没有该参数。在 `prompt` 中列出真实路径，子代理用 `read` 读取。 |

这里没有 pstack 预设或沙箱强制只读。提示约束和会话权限模式是唯一限制，中断能力取决于宿主会话暴露了什么。

## 模型

DSH 不安装 pstack 角色表，也从不读取 `.mdc` 规则。未传路由参数启动的子代理继承父会话的路由；除非宿主另有选择，它也保持父代理的推理强度。

| Cursor | DeepSeek Harness |
| --- | --- |
| `claude-<family>-<version>-<effort>[-fast]`，例如 `claude-opus-5-5-xhigh` | 没有 pstack 角色提供该路由。省略 `provider`、`model`、`reasoning_effort`，让子代理继承父会话路由。 |
| `gemini-*` 或其他非 Claude slug | 省略路由参数。 |
| `auto` 或 `inherit-parent` | 省略 `provider`、`model`、`reasoning_effort`。 |
| `pstack-models.mdc` 规则与 `~/.cursor/rules/pstack-models.mdc` | 不存在角色表，DSH 从不读取 `.mdc`；每个角色都省略路由参数。 |
| 角色值 `<model> <effort>`，例如 `opus high` | 没有角色表解析它。省略路由参数。 |

子代理模型选择的宿主授权门禁：

- DSH 宿主决定是否启用模型选择以及允许哪些路由。宿主启用并公布允许路由时，子代理调用只能从宿主公布的路由中传 `provider`、`model`、`reasoning_effort`（例如该工具可用时通过 `list_subagent_models` 获取）。宿主允许范围之外的路由会被运行时拒绝。
- 宿主未开启模型选择或允许路由为空时，显式传非父代路由会被拒绝，发现接口也只列出父代路由。此时省略路由参数，让子代理继承父会话路由。
- 请求的 slug 或路由被拒绝后，不要再传同一路由。退回到省略路由参数，然后说明子代理实际跑在哪条路由及原因。
- 不要在会话内部尝试修改宿主设置；路由授权是宿主侧控制。

## 路径与会话数据

| Cursor | DeepSeek Harness |
| --- | --- |
| `.cursor/skills/`、`~/.cursor/skills/` | 项目技能放在 `.dsh/skills/` 或 `.agents/skills/`；用户技能放在 `$DSH_HOME/skills/` 或 `$DSH_AGENTS_HOME/skills/`。 |
| `~/.cursor/plugins/`、`.cursor-plugin/plugin.json` | profile 位于 `$DSH_HOME/profiles/<name>/`，内含 `cordis.patch.yml`；插件清单是 `package.json` 的 `dsh` 段。 |
| `.cursor/rules/*.mdc`、always-applied 规则 | 通用规则走 `AGENTS.md` 链。DSH 从不读取 `.mdc`：项目 `AGENTS.md`/`AGENTS.local.md`（也接受 `CLAUDE.md`）、`$DSH_HOME/AGENTS.md` 与 `$DSH_AGENTS_HOME/AGENTS.md`。 |
| `https://github.com/cursor/plugins/blob/main/pstack/<path>` | 当该文件存在时使用 `<pstack>/<path>`。读本地副本，不要联网获取；需要时把 URL 给用户。 |
| `agents/*.md`、`docs/guide/*.md` | 这些上游文件不随包。给出 `https://github.com/cursor/plugins/tree/main/pstack/` 下的公开副本；代替角色文件的做法是把角色与约束写进子代理的 `prompt`。 |
| `~/.cursor/projects/<slug>/agent-transcripts/` 下的记录 | `$DSH_HOME/sessions/<workspace-key>/<session-id>/`，日志名为 `session[.vN].jsonl` 或 `session[.vN].jsonl.zstd`（默认 `DSH_HOME` 是 `~/.dsh`）。启用会话搜索工具时，那是模型面向的记录检索方式。随包的 `scripts/worktree-audit.sh` 读取该目录并解压 zstd 日志。 |

## 仅 Cursor 有的能力

对跳过的步骤，写 `Skipped in DeepSeek Harness: <step>. <reason>.` 后继续，不要询问或重试。若后续步骤需要该缺失输出，留下占位符并在提示中说明它。跳过的步骤不等于通过的步骤。

| Cursor | DeepSeek Harness |
| --- | --- |
| Cursor Projects 与 Project workers | 没有 Projects 运行时，也没有 project workers。把工作映射到本地工作树加 `subagent`（或 `subagent_fork`），跳过依赖托管项目机器的步骤。 |
| Cursor 云代理（`environment: "cloud"`） | 有 `enter_worktree` 时映射到本地工作树；跳过依赖云端机器本身的步骤。 |
| Bugbot | 没有 Bugbot 服务。把 PR 评论当作普通评审线程，通过 `bash` 运行步骤里的 `gh` 命令；没有检查项或评论时跳过等待 Bugbot。`scripts/watch-pr/github.ts` 只识别作者名包含 `bugbot` 的评论，并从 `RUN_ID:` 读取运行标识；其他评论按普通线程评审。 |
| Cursor 内置 babysit 技能与内置 PR 工具 | 没有内置 babysit 技能或 PR 工具。使用随包的 Babysit playbook（`playbooks/babysit.md`），通过 `bash` 运行步骤里的 `gh` 命令；这是正常工作，不写跳过行。 |
| Cursor Automations：routines、`update_state` routine 调用、webhook 唤醒、`SendToUser` 密钥请求 | 没有 routine 运行时或 webhook 接收器。按跳过行处理；有本地定时工具时，本地定时提醒只能替代计时器，不能替代 webhook。 |
| Cursor 的 `/loop` 命令 | 没有 `/loop` 命令。在当前回合按声明的节奏自己重复该检查，或会话暴露本地定时工具时使用它；`/loop` 命令本身写跳过行。 |
| 内联（`inline`）视频播放 | DSH 客户端内联渲染图片与 SVG；视频和音频显示为文件卡片，不能内联播放。把视频或截图生成为文件，链接其路径，并对内联播放要求写跳过行。 |
| 中断运行中的子代理 | 仅在会话暴露 `interrupt_agent` 时使用。内置预设可能禁用它；此时模型无法中断运行中的子代理，只能等待其完成或不再依赖它，并说明这一限制。 |
| 只读子代理沙箱 | 没有沙箱参数能强制只读。把约束写进 `prompt`，依赖会话权限模式，并用 `git status` 验证；提示文本是唯一约束。 |

## setup-pstack 与验证技能邀请

`/setup-pstack` 已随包并完成 DSH 适配，只保留“邀请”职责。其角色、预算与模型配置步骤被跳过，因为 DSH 没有 pstack 角色表或角色发现机制，子代理继承父会话路由。只保留验证技能邀请：项目没有让代理驱动真实应用的方式时，提及 `/create-verification-skill`；没有正式验证技能时，提及 `/create-formal-verification-skill`。
