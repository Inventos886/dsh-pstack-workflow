# pstack 状态标签页设计/实现说明

- 任务：pstack-status-tab
- 日期：2026-12-25
- 状态：已确认（2026-12-25；验收评审后补充了忽略 transient 流式分片与状态去重说明）
- 对应需求：[requirements-pstack-status-tab.md](requirements-pstack-status-tab.md)

## 1. 设计目标与约束

在现有 `dsh-pstack-workflow` 插件内增加一个只读的会话标签页，不新增运行时依赖、不修改宿主门禁逻辑与 HTTP 路由。客户端入口保持 classic `window.__ModuleLoader__` 模块格式，仅 `require('react')`。

已核实的外部契约（DSH 0.3.0-rc.5 安装源码）：

- `conversation.view` 是会话级 list 槽位；注册参数包含 `name`、`id`、`order`、`locale`、`label`，组件可只依赖标准会话 props，其中自动包含 `sessionId`。
- 内置视图顺序：对话 `order 0`、轨迹 `10`、上下文 `20`、编队 `30`、统计 `40`；新视图取 `order 50`，排在其后。
- 标签是否直接显示或收入“…”更多菜单由 DSH 标签栏宽度预算与固定规则决定；本插件不做额外控制。
- 客户端 `sessions` 服务提供 `binding(sessionId).eventSource`，具有 `getSnapshot()` 与 `subscribe(listener)`；事件窗口 revision 每次变化都会同步通知订阅者。流式输出的 transient 分片也会 append 并通知，因此提交读取前需按 change 过滤。
- 现有宿主路由 `GET /api/pstack-workflow/session?id=<sessionId>` 返回 `{ ok: true, status: { sessionId, workflowEnabled, gateMode, active, playbook, skillLoaded } }`；无记录且无 live agent 时返回 404。

## 2. 改动面

| 文件 | 改动 |
| --- | --- |
| `client.js` | 新增 locale 文案与辅助函数、会话状态标签页组件、`conversation.view` 注册，`inject` 增加 `sessions` |
| `tests/client.test.js` | 更新 fake ctx（增加 `sessions`）、注册断言；新增标签页状态与事件刷新测试 |
| `tests/static.test.js` | 更新“只注册 settings.section”的断言，改为允许 `settings.section` 与 `conversation.view`，并校验注入 `sessions`、无定时轮询 |
| `README.md` | 用户向补充标签页位置与展示内容 |
| `AGENTS.md` | AI 向更新 `client.js` 职责与已知限制 |
| `.engineering-workflow/pstack-status-tab/` | 需求、设计、验收报告 |

宿主文件 `index.js`、`lib/*`、路由与技能产物不改。

## 3. 客户端设计

### 3.1 槽位注册

`apply(ctx)` 中在现有 `settings.section` 注册之后增加：

```js
ctx.slots.inject('conversation.view', function () {
  return ctx.slots.register({
    name: 'conversation.view',
    id: 'pstack-status',
    order: 50,
    locale: NS,
    label: function () { return t('statusTab'); },
  }, StatusView);
});
```

- `StatusView` 是闭包内组件函数，接收标准会话 props，使用 `props.sessionId` 与闭包中的 `ctx.sessions`、`t`。
- 视图只在用户选中时由 DSH 挂载，因此未打开标签页时不会产生请求或订阅。
- `inject` 由 `['slots', 'locale']` 改为 `['slots', 'locale', 'sessions']`。

### 3.2 数据模型与状态机

定义规范化后的会话状态（`normalizeSessionStatus`）：

```text
{
  workflowEnabled: boolean,       // source.workflowEnabled === true
  gateMode: 'follow' | 'on' | 'off' | null,  // 非枚举值归一为 null（界面显示未知）
  active: boolean,                // source.active === true
  playbook: string | null,        // 非空字符串保留，否则 null
  skillLoaded: boolean,           // source.skillLoaded === true
}
```

视图状态（`useState`）：

```text
{ kind: 'loading' }
{ kind: 'unrecorded' }                       // 接口 404 或明确无记录
{ kind: 'ready', status }                    // 200 且响应体合法
{ kind: 'error', message }                   // 网络失败、非 2xx（404 除外）、响应体不合法
```

状态迁移：

- 首次挂载或会话切换：置 `loading`，请求一次。
- 200 合法响应：转 `ready`，保存规范化状态。
- 404：转 `unrecorded`，显示“该会话没有 pstack 工作流记录（未启用）”。
- 其他失败：转 `error`，消息为 `withDetail(t('statusRefreshFailed'), err)`（中文前缀“读取会话状态失败”/英文“Failed to load session status”）；复用 `failureDetail` 语义，空详情时不追加冒号。
- `ready` 状态下收到后续刷新结果：成功时原地更新；失败时转 `error`（不保留过期数据）。
- `error` 状态提供“重试”按钮；点击后递增 `reloadKey`，effect 清理旧订阅后重新订阅并加载。

加载函数 `load()`：

- 请求 `GET /api/pstack-workflow/session?id=` + `encodeURIComponent(sessionId)`，`headers: { accept: 'application/json' }`。
- 解析响应体并校验 `body.ok === true` 与 `body.status` 为对象，否则抛错走 `error`。
- 404 判定优先于通用失败：`response.status === 404` 时直接进入 `unrecorded`。

### 3.3 实时刷新与并发控制

在 `useEffect`（依赖 `[sessionId, reloadKey]`）内建立一次订阅与加载循环：

```text
let cancelled = false
let inFlight = false
let pending = false
async function load() {
  if (cancelled) return
  if (inFlight) { pending = true; return }
  inFlight = true
  try { ...请求并 setState... } finally {
    inFlight = false
    if (!cancelled && pending) { pending = false; void load() }
  }
}
const binding = ctx.sessions && typeof ctx.sessions.binding === 'function' ? ctx.sessions.binding(sessionId) : undefined
const eventSource = binding && binding.eventSource
const unsubscribe = eventSource && typeof eventSource.subscribe === 'function'
  ? eventSource.subscribe(function () {
      let change
      try { change = eventSource.getSnapshot().change } catch { change = undefined }
      if (hasStatusRelevantChange(change)) void load()
    })
  : undefined
void load()
return function () {
  cancelled = true
  if (typeof unsubscribe === 'function') { try { unsubscribe() } catch {} }
}
```

- `hasStatusRelevantChange(change)`：`settle-assistant` 无 `entry` 返回 false、有 `entry` 返回 true；`change.entries` 中只要存在 `type !== 'transient'` 的条目返回 true；其他形态（缺失/未知）返回 true。仅 transient 流式分片的 append 不触发读取。
- 请求成功 `setState` 时若上一状态为 `ready` 且五项字段与下一状态相同，返回 `prev` 避免无意义重渲染。
- 不使用 `setInterval`/`setTimeout`；仅由挂载和有效会话事件触发读取。
- 事件到达时若已有请求在途，只标记 `pending`；当前请求结束后再补一次最新读取，避免请求堆积。
- 由于同一时刻最多一个请求且 `cancelled` 在卸载/会话切换时置位，旧请求返回后不会 `setState`，新会话结果也不会被旧结果覆盖。
- `binding` 或 `eventSource` 不可用时仍执行首次加载，只是不订阅；不抛错。
- 重试按钮通过修改 `reloadKey` 状态并加入 effect 依赖触发重新挂载订阅与加载；初次之外每次重新加载都会重新订阅。

### 3.4 界面结构与样式

根节点为 `section`，`aria-label` 使用 `statusTitle`；内部自上而下：

1. 标题 `h2`：`pstack 工作流状态` / `pstack workflow status`。
2. 状态卡片（沿用现有 `styles.card` 风格与 `COLORS` 变量）：
   - `loading`：一行 `role="status"` 的“正在读取会话状态…”。
   - `unrecorded`：一行提示“该会话没有 pstack 工作流记录（未启用）”。
   - `error`：错误文本（`COLORS.error`）加“重试”按钮。
   - `ready`：六行只读条目，每行左侧标签、右侧值：
     - 工作流激活：`已激活` / `未激活`（`active`）
     - 会话工作流开关：`已开启` / `已关闭`（`workflowEnabled`）
     - 门禁模式：`跟随会话工作流` / `始终开启` / `始终关闭` / `未知`（`gateMode`）
     - 门禁是否生效：`已生效` / `未生效`（`active`）
     - poteto-mode 技能：`已加载` / `未加载`（`skillLoaded`）
     - 当前阶段（playbook）：`playbook` 名称 / `未申报`
3. 行元素使用 `dl`/`dt`/`dd` 或等价结构化标签，便于测试按文本与结构查询；不引入任何表单输入。

新增 locale 键（`zh` / `en` 均提供）：

```text
statusTab, statusTitle, statusLoading, statusUnrecorded, statusRetry,
statusRefreshFailed, statusWorkflowActive, statusWorkflowEnabled,
statusGateMode, statusGateEffective, statusSkillLoaded, statusPlaybook,
statusActive, statusInactive, statusOn, statusOff, statusEffective,
statusNotEffective, statusLoaded, statusNotLoaded, statusNotDeclared,
statusGateModeUnknown
```

门禁模式选项沿用已有 `gateModeFollow` / `gateModeOn` / `gateModeOff`。

### 3.5 无障碍与主题

- 加载/无记录/错误提示使用 `role="status"` 与 `aria-live="polite"`；重试按钮为原生 `button` 且 `type="button"`。
- 颜色全部使用现有 `COLORS` 主题变量，保持明暗主题兼容；不操作 DOM，不注入全局样式。

## 4. 测试设计

沿用 `tests/client.test.js` 的 vm 沙箱 + 假 React/ctx/fetch 模式：

- fake ctx 增加 `sessions: { binding(sessionId) { ... } }`，可返回带假事件源的绑定（记录 `subscribe`/取消订阅）或 `undefined`。
- 注册断言：`slotInjections` 包含 `settings.section`、`conversation.view`；`conversation.view` 条目 `id === 'pstack-status'`、`order === 50`、`locale === 'pstack-workflow'`、`label()` 为中文/英文“pstack 状态 / pstack status”。
- `StatusView` 挂载测试：
  1. 请求 URL 为 `/api/pstack-workflow/session?id=<encodeURIComponent(sessionId)>`；加载中显示加载文案；成功渲染六个状态字段与中文值；`playbook: null` 显示未申报；非法字段归一化（`gateMode: 'bogus'` 显示未知、`active` 缺失显示未激活）。
  2. 404 显示未启用/无记录；500/网络失败/`ok:false` 显示错误详情与重试按钮，点击重试后重新请求并恢复。
  3. 事件源 `subscribe` 被调用；触发监听回调后重新请求并更新界面；并发事件在当前请求进行中只合并为一次补读；卸载时调用取消订阅并忽略迟到响应。
  4. 事件源/绑定不可用时仍只加载一次，不抛错。
  5. 不调用 `setInterval` / `setTimeout`（可用断言或静态检查）。
- `tests/static.test.js`：更新槽位注入断言，校验 `conversation.view`、`sessions` 依赖、client 仍只 require react、无 `document.`、无 `setInterval(`。

全部测试离线运行，不访问真实网络与真实 DSH 会话。

## 5. 实现任务拆分（设计确认后派发）

写入范围互不重叠：

| 任务 | 写入范围 | 说明 |
| --- | --- | --- |
| T1 实现 | `client.js` | 新增辅助函数、StatusView、注册与 `inject`；不写测试与文档 |
| T2 测试 | `tests/client.test.js`、`tests/static.test.js` | 按第 4 节补测试；不修改 `client.js`，发现实现问题回报给主代理/T1 |
| T3 文档 | `README.md`、`AGENTS.md` | 更新用户向说明与 AI 向目录/约束说明 |

吞吐检查点：

- 阻塞先行：设计确认后才派发 T1/T2/T3。
- 独立工作流：T2 测试与 T3 文档写入范围不相交，可与 T1 并行；T2 按设计契约编写，若契约不清由主代理裁决。
- 共享可变状态：两处会共享对 `client.js` 接口约定的理解；以本设计文档第 3 节为唯一契约，代码与测试不共享其他状态。
- 最小安全拆分：实现与测试强耦合且同属一个组件契约，T1 与 T2 由不同成员分别负责以保留审查分离，但不再拆更细。

主代理负责：审查最终 diff、运行 `pnpm run ci`、尝试真实 DSH Web 验证、编写验收报告并汇报。

## 6. 验证方式

1. 自动验证：`pnpm run ci`（build、typecheck、lint、check:manifest、check:skills、test）全量通过。
2. 定向测试：`node --test tests/client.test.js tests/static.test.js` 通过，覆盖 AC-1 至 AC-5。
3. 真实页面验证（AC-7）：插件以 `link:/home/dsh/dsh-pstack-workflow` 装入当前 web profile；实现后刷新 `http://127.0.0.1:3080` 的 DSH Web，在会话标签栏或“…”菜单找到“pstack 状态”，点击后核对当前会话显示：工作流激活、门禁模式、是否生效、技能已加载、当前 playbook。若因门禁/环境无法操作真实页面，则记录为未验证及原因。

## 7. 风险与未验证项

- 客户端 `sessions.binding().eventSource` 来自已安装 DSH 源码核对，尚未在浏览器运行态验证；真实页面验证步骤会覆盖。
- 刷新在浏览器中需要重新加载客户端模块（页面刷新或 DSH 插件重载）；是否需要重启 DSH 在实施时确认。
- 全局设置变更不产生会话事件，标签页不轮询，因此设置页修改门禁模式后要等下一次会话事件或重新打开/重试才刷新（需求已记录）。
- 新标签在标签栏的直接可见性或“…”菜单位置由 DSH 布局与固定规则决定，不作为改造 DSH 的范围。
- 404 仅代表宿主无记录且无 live agent；当前活跃会话通常返回 200 且字段为未启用值，两者都按需求展示。
