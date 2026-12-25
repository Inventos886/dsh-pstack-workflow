// pre-step 注入器：按 DSH 技能消息格式注入 poteto-mode 技能内容与门禁状态上下文。
// 注入失败不影响本轮请求（失败开放）；不向系统提示写入任何文本。

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { POTETO_SKILL_NAME } from './gate.js';

function escapeAttr(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

function escapeText(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function hostSuffix(host) {
  if (host === undefined) return '';
  return ` on host ${escapeText(JSON.stringify(host))}`;
}

function resourceHint(skill) {
  const base = skill?.resourceBase;
  if (base === undefined || base === null) {
    const provider = typeof skill?.provider === 'string' && skill.provider.length > 0 ? skill.provider : 'pstack-workflow';
    return [
      `Resources for this skill are managed by provider "${escapeText(provider)}".`,
      'Load referenced resources only as needed.',
    ];
  }
  if (base.kind === 'directory') {
    return [
      `Base directory for this skill: ${escapeText(base.path)}${hostSuffix(base.host)}`,
      'Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.',
    ];
  }
  if (base.kind === 'url') {
    return [
      `Base URL for this skill: ${escapeText(base.url)}`,
      'Resolve relative URLs mentioned by this skill against the base URL before using them. Load referenced resources only as needed.',
    ];
  }
  if (base.kind === 'opaque') {
    return [`Resources for this skill: ${escapeText(base.description)}`, 'Load referenced resources only as needed.'];
  }
  return ['Load referenced resources only as needed.'];
}

/** 与 DSH renderSkillContent 相同格式的 <skill_content name="poteto-mode"> 文本。 */
export function renderPotetoSkillContent(skill) {
  const name = typeof skill?.name === 'string' && skill.name.length > 0 ? skill.name : POTETO_SKILL_NAME;
  const content = typeof skill?.content === 'string' ? skill.content : '';
  return [
    `<skill_content name="${escapeAttr(name)}">`,
    '<skill_resources>',
    ...resourceHint(skill),
    '</skill_resources>',
    '',
    '<skill_instructions>',
    content,
    '</skill_instructions>',
    '</skill_content>',
  ].join('\n');
}

/** 创建一条与 DSH 技能加载消息同形的用户消息。 */
export function createPotetoSkillMessage(skill) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: renderPotetoSkillContent(skill) }],
    source: { kind: 'skill-invocation', name: POTETO_SKILL_NAME, form: 'instructions' },
  };
}

/** 判断消息列表里是否已有 poteto-mode 的技能调用消息。 */
export function hasPotetoSkillMessage(messages) {
  if (!Array.isArray(messages)) return false;
  return messages.some((message) => {
    const source = message?.source;
    return source?.kind === 'skill-invocation' && source?.name === POTETO_SKILL_NAME;
  });
}

/** 门禁状态上下文的去重键：按当前申报的 playbook 区分。 */
export function gateContextKey(state) {
  return state?.playbook ?? '-';
}

/** 生成中文简短门禁状态上下文（含三条规则、当前状态、可用动作与子代理首行要求）。 */
export function gateContextText(state, workerPath) {
  const hasPlaybook = typeof state?.playbook === 'string' && state.playbook.length > 0;
  const playbookText = hasPlaybook ? state.playbook : '未申报';
  const skillText = state?.skillLoaded === true ? '已加载' : '未加载';
  const expectedLine = `Read ${workerPath} before anything else.`;
  const lines = [
    'Poteto 门禁已激活，以下三条规则生效：',
    `- subagent_kickoff：调用 subagent/subagent_fork 时，prompt 首行必须精确为：${expectedLine}`,
    '- playbook_declare：调用 write/edit/apply_patch 前必须已通过 pstack_gate 的 declare_playbook 动作申报当前 playbook。',
    '- skill_required：调用 write/edit/apply_patch 前 poteto-mode 技能必须已加载。',
    `当前 playbook：${playbookText}；poteto-mode 技能：${skillText}。`,
    '可用 pstack_gate 动作：status（查看门禁状态、当前 playbook、技能加载状态与未满足的前置条件）、declare_playbook（申报当前所选 playbook）。',
  ];
  if (hasPlaybook) {
    lines.push(`已通过 pstack_gate 申报 playbook ${state.playbook}，后续写文件按该 playbook 执行；如需更换请再次调用 pstack_gate 的 declare_playbook。`);
  } else {
    lines.push('尚未申报 playbook：写入前请先调用 pstack_gate 的 declare_playbook 申报当前所选 playbook。');
  }
  return lines.join('\n');
}

/** 创建一条门禁状态上下文消息，source 携带去重 key。 */
export function createGateContextMessage(state, key, workerPath) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: gateContextText(state, workerPath) }],
    source: { kind: 'pstack-workflow-gate', key },
  };
}

/** 判断消息列表里是否已有指定 key 的门禁状态上下文。 */
export function hasGateContextMessage(messages, key) {
  if (!Array.isArray(messages)) return false;
  return messages.some((message) => {
    const source = message?.source;
    return source?.kind === 'pstack-workflow-gate' && source?.key === key;
  });
}

/**
 * 读取会话当前可见历史中的 user/message 数据，用于跨 step 去重。
 * 优先按 surface.nodes 只读可见事件（被压缩裁剪的消息不再算已注入）；无 surface 时按 seq 读取全部历史。
 * 读取失败返回空数组（失败开放，不影响本轮注入）。
 * @param {any} session DSH Session 或测试替身
 * @returns {any[]}
 */
export function visibleHistoryMessages(session) {
  try {
    if (!session || typeof session !== 'object') return [];
    const messages = [];
    const collect = (event) => {
      if (event?.type === 'user/message' && event.data !== undefined && event.data !== null) {
        messages.push(event.data);
      }
    };
    if (typeof session.eventAt === 'function') {
      const visible = session.surface?.nodes;
      if (visible !== undefined && visible !== null && typeof visible[Symbol.iterator] === 'function') {
        for (const seq of visible) {
          try {
            collect(session.eventAt(seq));
          } catch {
            // 单条历史读取失败时跳过该条，继续检查其余可见历史。
          }
        }
        return messages;
      }
      if (Number.isInteger(session.seq) && session.seq >= 0) {
        for (let seq = 0; seq < session.seq; seq += 1) {
          try {
            collect(session.eventAt(seq));
          } catch {
            // 同上，忽略单条不可读事件。
          }
        }
        return messages;
      }
    }
    if (Array.isArray(session.log)) {
      for (const event of session.log) collect(event);
    }
    return messages;
  } catch {
    return [];
  }
}

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

function logWarn(logger, message, error) {
  try {
    if (error === undefined) logger?.warn?.(message);
    else logger?.warn?.(`${message}：${describeError(error)}`);
  } catch {
    // 日志失败不影响注入器。
  }
}

/**
 * 创建 agent/pre-step 注入器：门禁激活时注入技能消息与状态上下文，并按需持久化 skillLoaded。
 * next() 的异常与 reject 决策原样返回；保留 decision 的其他字段。
 */
export function createGateInjector({ resolveState, writeRecord, loadSkill, skillDir, logger }) {
  return async function gateInjector(payload, next) {
    const decision = await next();
    if (decision?.kind === 'reject') return decision;
    const agent = payload?.agent;
    const session = agent?.session;
    if (!session) return decision;
    try {
      const state = resolveState(agent);
      if (!state?.eligible) return decision;
      const currentRecord = {
        workflowEnabled: state.workflowEnabled,
        skillLoaded: state.skillLoaded === true,
        playbook: state.playbook ?? null,
      };
      if (!state.hasRecord) {
        try {
          await writeRecord(session.id, currentRecord);
        } catch (error) {
          logWarn(logger, 'pstack-workflow: 写入会话 seed 记录失败', error);
        }
      }
      let changed = false;
      let effectiveSkillLoaded = state.skillLoaded === true;
      let messages = Array.isArray(decision?.messages) ? decision.messages : [];
      if (state.active) {
        const history = visibleHistoryMessages(session);
        const skillPresentNow = () => (
          hasPotetoSkillMessage(messages)
          || hasPotetoSkillMessage(payload.messages)
          || hasPotetoSkillMessage(history)
        );
        let skillLoadedNow = false;
        if (!skillPresentNow()) {
          let skill;
          let loadFailed = false;
          try {
            skill = await loadSkill({ agent, session, signal: payload.signal });
          } catch (error) {
            loadFailed = true;
            logWarn(logger, 'pstack-workflow: 加载 poteto-mode 技能失败', error);
          }
          if (skill && typeof skill.content === 'string') {
            messages = [...messages, createPotetoSkillMessage(skill)];
            changed = true;
            skillLoadedNow = true;
            effectiveSkillLoaded = true;
          } else if (!loadFailed) {
            logWarn(logger, 'pstack-workflow: poteto-mode 技能不可用（缺少内容）');
          }
        }
        const skillPresent = skillPresentNow();
        if (skillPresent) effectiveSkillLoaded = true;
        if (skillLoadedNow || (state.skillLoaded !== true && skillPresent)) {
          try {
            await writeRecord(session.id, { ...currentRecord, skillLoaded: true });
            effectiveSkillLoaded = true;
          } catch (error) {
            logWarn(logger, 'pstack-workflow: 写入 skillLoaded 标记失败', error);
          }
        }
        const contextState = effectiveSkillLoaded === state.skillLoaded
          ? state
          : { ...state, skillLoaded: effectiveSkillLoaded };
        const key = gateContextKey(contextState);
        if (
          !hasGateContextMessage(messages, key)
          && !hasGateContextMessage(payload.messages, key)
          && !hasGateContextMessage(history, key)
        ) {
          const workerPath = path.join(skillDir, 'worker.md');
          messages = [...messages, createGateContextMessage(contextState, key, workerPath)];
          changed = true;
        }
      }
      return changed ? { ...decision, messages } : decision;
    } catch (error) {
      logWarn(logger, 'pstack-workflow: 门禁状态注入失败', error);
      return decision;
    }
  };
}
