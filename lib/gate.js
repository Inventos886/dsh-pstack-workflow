// Poteto 纯门禁逻辑：预设门槛、门禁状态解析、写入前置条件与工具守卫判定。
// 不读写文件、不发起网络；resolveState 由宿主入口注入（失败开放）。

import path from 'node:path';
import { PLAYBOOKS } from './playbooks.js';

export const POTETO_SKILL_NAME = 'poteto-mode';
export const GATE_ERROR_NAME = 'PstackWorkflowGateError';
export const GATE_DENIED_CODE = 'PSWG_GATE_DENIED';
export const GATE_RULES = Object.freeze(['subagent_kickoff', 'playbook_declare', 'skill_required']);
export const WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch']);
export const SUBAGENT_TOOLS = new Set(['subagent', 'subagent_fork']);

/** 预设门槛：undefined 与除 minimal/chat 之外的预设支持 Poteto。 */
export function potetoSupportsPreset(preset) {
  if (preset === undefined) return true;
  if (preset === 'minimal' || preset === 'chat') return false;
  return true;
}

/**
 * 解析当前会话的门禁状态（纯函数，返回新对象）。
 * @param {{ preset?: string, origin?: string, record?: { workflowEnabled?: boolean, skillLoaded?: boolean, playbook?: string | null }, settings?: { potetoDefault?: boolean, gateMode?: string } }} [input]
 * @returns {{ eligible: boolean, active: boolean, workflowEnabled: boolean, gateMode: string, playbook: string | null, skillLoaded: boolean, hasRecord: boolean }}
 */
export function resolveGate({ preset, origin, record, settings } = {}) {
  const eligible = origin !== 'subagent' && potetoSupportsPreset(preset);
  const hasRecord = record !== undefined;
  const gateMode = settings?.gateMode ?? 'follow';
  const workflowEnabled = record ? record.workflowEnabled === true : settings?.potetoDefault === true;
  const active = eligible && (gateMode === 'on' ? true : gateMode === 'off' ? false : workflowEnabled);
  const playbook = record?.playbook ?? null;
  const skillLoaded = record?.skillLoaded === true;
  return { eligible, active, workflowEnabled, gateMode, playbook, skillLoaded, hasRecord };
}

/** 子代理工具 prompt 参数必须精确匹配的首行。 */
export function expectedWorkerFirstLine(skillDir) {
  return `Read ${path.join(skillDir, 'worker.md')} before anything else.`;
}

/** 写文件前置条件缺项（skill_required 在前，playbook_declare 在后）。 */
export function missingWritePreconditions(state) {
  const missing = [];
  if (!state?.skillLoaded) missing.push('skill_required');
  if (!state?.playbook || !PLAYBOOKS.includes(state.playbook)) missing.push('playbook_declare');
  return missing;
}

function writeRejectionReason(toolName, missing) {
  const actions = [];
  if (missing.includes('skill_required')) {
    actions.push('poteto-mode 技能尚未加载，必须先加载该技能（等待 pre-step 注入或手动加载）');
  }
  if (missing.includes('playbook_declare')) {
    actions.push('尚未申报 playbook，必须先调用 pstack_gate 的 declare_playbook 动作申报当前所选 playbook');
  }
  return `Poteto 门禁已激活，已拒绝工具 ${toolName} 的调用：缺少规则 ${missing.join('、')}。${actions.join('；')}。可调用 pstack_gate 的 status 动作查看当前状态；请补齐前置条件后再调用 ${toolName}，不要绕过门禁。`;
}

function subagentRejectionReason(toolName, expectedLine) {
  return `Poteto 门禁已激活，已拒绝工具 ${toolName} 的调用：缺少规则 subagent_kickoff。调用该工具时 prompt 参数的首行必须精确等于：${expectedLine} 请将该行作为 prompt 的第一行后重试，不要绕过门禁。`;
}

/**
 * 工具守卫：读取状态失败、状态为空或门禁未激活时放行（失败开放）。
 * 仅拦截 write/edit/apply_patch 与 subagent/subagent_fork；其他工具放行。
 * @param {any} exec
 * @param {(agent: any) => any} resolveState
 * @param {{ skillDir?: string }} [options]
 * @returns {{ reason: string, info: { name: string, code: string } } | undefined}
 */
export function evaluateGuard(exec, resolveState, { skillDir } = {}) {
  let state;
  try {
    state = resolveState(exec?.agent);
  } catch {
    return undefined;
  }
  if (!state || state.active !== true) return undefined;
  const name = exec?.name;
  if (WRITE_TOOLS.has(name)) {
    const missing = missingWritePreconditions(state);
    if (missing.length === 0) return undefined;
    return {
      reason: writeRejectionReason(name, missing),
      info: { name: GATE_ERROR_NAME, code: GATE_DENIED_CODE },
    };
  }
  if (SUBAGENT_TOOLS.has(name)) {
    const prompt = exec?.arguments?.prompt;
    const expected = expectedWorkerFirstLine(skillDir);
    const firstLine = typeof prompt === 'string' ? prompt.split(/\r?\n/)[0] : undefined;
    if (firstLine === expected) return undefined;
    return {
      reason: subagentRejectionReason(name, expected),
      info: { name: GATE_ERROR_NAME, code: GATE_DENIED_CODE },
    };
  }
  return undefined;
}
