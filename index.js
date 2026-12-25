// DSH 本地插件 dsh-pstack-workflow：poteto-mode 技能 + 纯门禁式 Poteto 控制。
// 只依赖 node: 内置模块与本包自身文件；不导入任何 DSH 内部包。
// 不注册系统提示 section/context、不注册命令、不写检查点、不启动遍历已有的会话。

import { fileURLToPath } from 'node:url';
import { resolveDshHome, createSettingsStore } from './lib/settings.js';
import { openSessionStore } from './lib/session-store.js';
import { resolveGate, evaluateGuard } from './lib/gate.js';
import { createGateInjector } from './lib/injector.js';
import { createGateTool } from './lib/gate-tool.js';
import { checkUpstreamVersion } from './lib/version.js';
import { createRoutes } from './lib/routes.js';

export const name = 'pstack-workflow';
export const inject = ['tools', 'skills', 'webServer', 'storageDomain'];

const POTETO_SKILL_NAME = 'poteto-mode';

/** 会话工作目录：session.header.cwd 为非空字符串时使用，否则回退进程 cwd。 */
function resolveCwd(session) {
  const cwd = session?.header?.cwd;
  return typeof cwd === 'string' && cwd.length > 0 ? cwd : process.cwd();
}

/** 本包随包技能目录（poteto-mode）的绝对路径，去掉尾部斜杠。 */
function resolveSkillDir() {
  return fileURLToPath(new URL('./dist/pstack/skills/poteto-mode', import.meta.url)).replace(/[\\/]+$/, '');
}

/** Cordis 插件入口：装配设置、会话 sidecar、pstack_gate 工具、工具守卫、pre-step 注入器与 HTTP 路由。 */
export async function apply(ctx) {
  // 1. 全局设置：真实 I/O 错误直接向上抛出，使插件启动失败；文件损坏或缺省由 createSettingsStore 回落默认值。
  const settingsStore = createSettingsStore(resolveDshHome());

  // 2. 会话 sidecar（storageDomain 域 pstack_workflow）；随插件卸载关闭域。
  const sessionStore = await openSessionStore(ctx.storageDomain);
  ctx.effect(() => () => sessionStore.close(), 'pstack-workflow: session-domain');

  // 3. 随包技能目录：守卫的子代理首行与注入器的状态上下文都基于它计算 worker.md 路径。
  const skillDir = resolveSkillDir();

  // 4. 预设读取与门禁状态解析（同步，供守卫与注入器同步判定）。
  const presetOf = agent => ctx.get('agentPresets')?.presetForSession?.(agent.session) ?? agent.session.header.agentPreset;
  const resolveState = agent => {
    const session = agent?.session;
    if (typeof session?.id !== 'string' || session.id.length === 0) return undefined;
    const record = sessionStore.get(session.id);
    return resolveGate({
      preset: presetOf(agent),
      origin: session.header?.origin,
      record,
      settings: settingsStore.get(),
    });
  };
  const loadSkill = ({ agent, session, signal }) => ctx.skills.get(POTETO_SKILL_NAME, { scope: agent, cwd: resolveCwd(session), signal });

  // 5. pstack_gate 工具（status / declare_playbook）。
  ctx.effect(() => ctx.tools.register(createGateTool({ resolveState, writeRecord: sessionStore.put })), 'pstack-workflow: gate-tool');

  // 6. 工具守卫：只拦截 write/edit/apply_patch 与 subagent/subagent_fork，失败开放。
  ctx.effect(() => ctx.tools.guard(exec => evaluateGuard(exec, resolveState, { skillDir })), 'pstack-workflow: gate-guard');

  // 7. pre-step 注入器：门禁激活时注入一次 poteto-mode 技能消息与门禁状态上下文。
  const injector = createGateInjector({
    resolveState,
    writeRecord: sessionStore.put,
    loadSkill,
    skillDir,
    logger: ctx.logger,
  });
  ctx.effect(() => ctx.on('agent/pre-step', injector), 'pstack-workflow: gate-inject');

  /** 读取一个会话的门禁状态；既无记录也无 live agent 时返回 null（路由 404）。 */
  const sessionStatus = id => {
    const agent = ctx.get('agents')?.get?.(id) ?? undefined;
    const record = sessionStore.get(id);
    if (record === undefined && agent === undefined) return null;
    const state = resolveGate({
      preset: agent === undefined ? undefined : presetOf(agent),
      origin: agent?.session?.header?.origin,
      record,
      settings: settingsStore.get(),
    });
    return {
      sessionId: id,
      workflowEnabled: state.workflowEnabled,
      gateMode: state.gateMode,
      active: state.active,
      playbook: state.playbook,
      skillLoaded: state.skillLoaded,
    };
  };

  /** 写入一个会话的工作流开关：无记录时 seed，有记录时保留其它字段；返回写入后的状态。 */
  const setSessionWorkflow = async (id, enabled) => {
    if (typeof id !== 'string' || id.length === 0) throw new TypeError('会话 id 必须是非空字符串');
    if (typeof enabled !== 'boolean') throw new TypeError('enabled 必须是布尔值');
    const record = sessionStore.get(id);
    const next = record === undefined
      ? { workflowEnabled: enabled, skillLoaded: false, playbook: null }
      : { ...record, workflowEnabled: enabled };
    await sessionStore.put(id, next);
    return sessionStatus(id);
  };

  /** 只在路由被调用时联网检查上游 pstack 版本；启动与构建时不联网。 */
  const versionCheck = () => checkUpstreamVersion();

  // 8. HTTP 路由（/api/pstack-workflow/*）：卸载时调用全部注册返回的 disposer。
  const routes = createRoutes({ settingsStore, sessionStatus, setSessionWorkflow, versionCheck });
  ctx.effect(() => {
    const disposers = routes.map(route => ctx.webServer.register(route));
    return () => {
      for (const dispose of disposers) dispose();
    };
  }, 'pstack-workflow: routes');
}
