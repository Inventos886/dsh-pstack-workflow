# pstack 状态标签页验收报告

- 任务：pstack-status-tab
- 日期：2026-12-25
- 结论：离线自动化验收通过（`pnpm run ci` exit 0，147 项测试通过）；真实 DSH Web 页面交互验收未执行，列为未验证项。
- 对应文档：[requirements-pstack-status-tab.md](requirements-pstack-status-tab.md)、[design-pstack-status-tab-01.md](design-pstack-status-tab-01.md)

## 1. 交付内容

在 `dsh-pstack-workflow` 插件中新增会话标签页“pstack 状态”/“pstack status”（`conversation.view` 槽，id `pstack-status`，order 50，排在内置视图之后）：

- 只读展示工作流激活、会话工作流开关、门禁模式、门禁是否生效、`poteto-mode` 技能加载状态、当前 playbook（未申报显示未申报）。
- 首次打开读取 `GET /api/pstack-workflow/session?id=<sessionId>`；随后订阅 `ctx.sessions.binding(sessionId).eventSource`，仅在非 transient 的有效事件变化或带 entry 的 assistant 结算时重新读取，忽略流式分片；不轮询、不使用定时器；在途请求合并补读，卸载/切换会话忽略迟到响应；返回状态未变化不触发重渲染。
- 404 显示无记录/未启用；其他失败显示“读取会话状态失败”与错误详情及“重试”按钮；中英文文案与明暗主题变量。

改动文件：

| 文件 | 说明 |
| --- | --- |
| `client.js` | 新增文案、`normalizeSessionStatus`/`readSessionStatusResponse`/`sameSessionStatus`/`hasStatusRelevantChange`、`StatusView`、`conversation.view` 注册；`inject` 增加 `sessions` |
| `tests/client.test.js` | fake ctx 增加 sessions/事件源；注册与状态/事件/重试/竞态测试 |
| `tests/static.test.js` | 更新槽位、inject、仅 require react、无定时轮询等静态断言 |
| `README.md`、`AGENTS.md` | 用户向与 AI 向文档同步 |
| `.engineering-workflow/pstack-status-tab/` | 需求、设计与本验收报告 |

未修改：`package.json`（无新增依赖）、`index.js`、`lib/*`、HTTP 路由、随包技能内容与 `overrides/`；`pnpm run build` 重新生成 `dist/`，`pnpm run check:skills` 与静态测试确认无漂移。

## 2. 验收标准证据

| 标准 | 结果 | 证据 |
| --- | --- | --- |
| AC-1 标签页注册与顺序 | 通过 | `tests/client.test.js` 注册用例断言 `conversation.view`、id `pstack-status`、order 50、locale、中英文 label；`tests/static.test.js` 静态断言两槽注册 |
| AC-2 六项字段展示与归一化 | 通过 | `tests/client.test.js` 成功响应、门禁模式/未激活组合、未申报 playbook、非法或缺失字段归一化、英文文案用例 |
| AC-3 404/失败/加载态与重试 | 通过 | `tests/client.test.js` 加载态、404 无记录、500/无错误体/网络失败/`ok:false`/非法响应、点击重试恢复用例 |
| AC-4 事件刷新与无轮询 | 通过 | `tests/client.test.js` durable/transient 过滤、settle-assistant entry、change 缺失与 getSnapshot 抛错、事件触发刷新、在途合并补读、状态去重用例；静态测试断言无 `setInterval`/`setTimeout` |
| AC-5 竞态与卸载清理 | 通过 | `tests/client.test.js` 切换会话取消旧订阅并忽略迟到响应、卸载取消订阅与迟到响应、unsubscribe 抛错保护用例 |
| AC-6 无新依赖与全量检查 | 通过 | 最终 `pnpm run ci` exit 0（build、typecheck、lint、check:manifest、check:skills、test），`tests 147 / pass 147 / fail 0`；定向 `node --test tests/client.test.js tests/static.test.js` `tests 39 / pass 39 / fail 0`；`client.js` 仍仅 `require('react')` |
| AC-7 真实 DSH Web 页面点击验证 | 未验证 | 当前环境无浏览器控制工具；DSH Web `http://127.0.0.1:3080` 未携带会话认证时返回 401。按 DSH 验证参考未查找凭据、未启动独立浏览器绕过认证。 |

## 3. 验证记录

- 最终 `pnpm run ci`：exit 0（约 8 秒），输出 `tests 147 / pass 147 / fail 0`。
- 定向 `node --test tests/client.test.js tests/static.test.js`：exit 0，`tests 39 / pass 39 / fail 0`。
- 所有测试离线运行，使用假 `window.__ModuleLoader__`、假 React/ctx/fetch/事件源，不访问网络、不运行真实 DSH 会话。
- 实现与测试均由子代理在互不重叠写入范围内完成，主代理复核 `client.js` 关键实现与文档，并执行最终检查。

## 4. 独立 UI/UX 评审处置

已按要求运行一次只读 UI/UX 评审子代理（无浏览器运行态证据，仅源码/测试/文档评审）。主要发现与处置：

- **流式分片高频触发读取**：已修复。订阅回调先检查 `eventSource.getSnapshot().change`，忽略仅 `transient` 分片与无 entry 的 `settle-assistant`；有效事件仍实时刷新；补充测试覆盖。
- **首次读取失败文案与取消订阅异常**：已修复。文案改为“读取会话状态失败”/“Failed to load session status”；`unsubscribe()` 包 try/catch。
- **刷新失败清空已展示数据**：保留现有行为（已确认设计明确“不保留过期数据”）。如后续希望失败时保留上次值并内联报错，可作为独立改进。
- **“工作流激活”与“门禁是否生效”同取 `active`**：按要求 FR-2.1/FR-2.2 分别展示，两者含义相同是宿主数据本身如此；未合并。
- **标签名称/截断、常驻 live region、宽屏与滚动布局、404 无重试入口**：未在本轮改动；属于低严重度体验改进，且真实布局与无障碍行为无法在无浏览器环境确认。
- **`inject: ['sessions']` 为必需依赖**：保留；`sessions` 是 DSH 客户端核心服务，且绑定/事件源缺失时仍降级为首次读取。服务本身不可用时的仓库装配行为未在真实运行态验证。
- **文档不一致**：已修正需求/设计状态标识、重试与订阅描述、effect 依赖、六行条目数量，并在需求 FR-3.2 与设计 §3.3 记录 transient 过滤与状态去重；README/AGENTS 已同步。

## 5. 未验证项与已知限制

1. **AC-7 真实 DSH Web 页面**：未验证标签页在真实标签栏/“…”菜单中的实际位置、标签是否截断、点击后的渲染/加载/错误/重试交互、明暗主题视觉与读屏/键盘行为。需要在带认证的真实浏览器中刷新页面后人工或自动化确认。
2. **生效方式**：插件以 `link:/home/dsh/dsh-pstack-workflow` 装入当前 web profile；`client.js` 改动后浏览器是否需要刷新或插件重载尚未在真实页面验证（预期刷新页面后由客户端模块重新加载）。
3. **运行时订阅契约**：`sessions.binding(sessionId).eventSource` 的 `getSnapshot()`/`subscribe()` 依据已安装 DSH 0.3.0-rc.5 源码核对，未在浏览器运行态实际观察事件通知与请求次数。
4. **设置变更刷新时机**：全局设置变更（`gateMode`/`potetoDefault`）不产生会话事件，标签页不轮询，因此需等下一次有效会话事件或重新打开/重试才刷新（已写入 README 限制）。
5. **标签可见位置**：直接显示或收入“…”菜单由 DSH 标签栏布局与固定规则决定，本插件不控制。
6. **Git 状态**：仓库位于 `master`，无历史提交与远端；本次未创建提交或 PR，所有改动仍在工作区，留给用户审阅后处理。

## 6. 后续可选改进（未纳入本次范围）

- 刷新失败时保留上次成功状态并显示内联错误与重试（需调整已确认设计）。
- 更常驻的读屏 live region、404 状态重试入口、宽屏居中的最大宽度布局与底部输入区预留空间（需真实页面验证）。
- 支持对设置变更等非会话事件触发刷新（当前按“不轮询”需求未做）。
