// pstack_gate 工具定义：查看 Poteto 门禁状态或申报当前 playbook。
// 工具调用只读写本插件的会话门禁状态，不执行业务动作。

import { PLAYBOOKS } from './playbooks.js';
import { GATE_RULES, missingWritePreconditions } from './gate.js';

const ACTIONS = Object.freeze(['status', 'declare_playbook']);

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

const TOOL_DESCRIPTION = [
  'Poteto 门禁状态工具：用 action=status 查看门禁状态，用 action=declare_playbook 申报当前所选 playbook。',
  '当会话的 Poteto 门禁激活时（gateMode=on，或 gateMode=follow 且会话工作流已开启；子代理来源会话与 minimal/chat 预设不激活），以下三条规则生效：',
  '1) skill_required：调用 write/edit/apply_patch 前 poteto-mode 技能必须已加载（门禁激活后由 pre-step 自动注入）；',
  '2) playbook_declare：调用 write/edit/apply_patch 前必须已通过本工具的 declare_playbook 动作申报当前 playbook（22 个之一）；',
  '3) subagent_kickoff：调用 subagent/subagent_fork 时，prompt 的首行必须精确为 Read <poteto-mode 技能目录>/worker.md before anything else.。',
  '写文件前请先确认技能已加载并申报 playbook；declare_playbook 仅在门禁激活时被接受。',
].join('\n');

/** 创建 pstack_gate 的 DSH 工具定义。 */
export function createGateTool({ resolveState, writeRecord }) {
  return {
    name: 'pstack_gate',
    resident: true,
    description: TOOL_DESCRIPTION,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [...ACTIONS],
        },
        playbook: {
          type: 'string',
          enum: [...PLAYBOOKS],
        },
      },
    },
    output: {
      schema: {},
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const session = exec?.agent?.session;
      if (!session || typeof session.id !== 'string' || session.id.length === 0) {
        throw new Error('pstack_gate 无法确定当前会话：缺少 exec.agent.session');
      }
      let state;
      try {
        state = resolveState(exec.agent);
      } catch (error) {
        throw new Error(`pstack_gate 无法读取门禁状态：${describeError(error)}`, { cause: error });
      }
      if (!state) throw new Error('pstack_gate 无法读取门禁状态：resolveState 未返回状态');
      const action = args?.action;
      if (action === 'status') {
        return {
          action,
          eligible: state.eligible,
          active: state.active,
          workflowEnabled: state.workflowEnabled,
          gateMode: state.gateMode,
          playbook: state.playbook,
          skillLoaded: state.skillLoaded,
          playbooks: [...PLAYBOOKS],
          rules: [...GATE_RULES],
          missing: state.active ? missingWritePreconditions(state) : [],
        };
      }
      if (action === 'declare_playbook') {
        if (state.eligible === false || state.active !== true) {
          throw new Error('Poteto 门禁未激活：当前会话不满足门禁激活条件（预设不支持、子代理来源或工作流未开启），无法申报 playbook。');
        }
        const playbook = args?.playbook;
        if (typeof playbook !== 'string' || !PLAYBOOKS.includes(playbook)) {
          throw new Error(`未知 playbook：${String(playbook)}；可选：${PLAYBOOKS.join('、')}`);
        }
        await writeRecord(session.id, {
          workflowEnabled: state.workflowEnabled,
          skillLoaded: state.skillLoaded,
          playbook,
        });
        const missing = missingWritePreconditions({ ...state, playbook });
        return {
          action,
          accepted: true,
          playbook,
          active: true,
          skillLoaded: state.skillLoaded,
          missing,
        };
      }
      throw new Error(`pstack_gate 不支持的动作：${String(action)}；可选：status、declare_playbook`);
    },
  };
}
