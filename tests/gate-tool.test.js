import test from 'node:test';
import assert from 'node:assert/strict';
import { createGateTool } from '../lib/gate-tool.js';
import { PLAYBOOKS } from '../lib/playbooks.js';
import { GATE_RULES } from '../lib/gate.js';

/** @param {Record<string, any>} [overrides] */
function gateState(overrides = {}) {
  return {
    eligible: true,
    active: true,
    workflowEnabled: true,
    gateMode: 'follow',
    playbook: null,
    skillLoaded: false,
    hasRecord: true,
    ...overrides,
  };
}

function setupTool(options = {}) {
  const writes = [];
  const resolved = [];
  const tool = createGateTool({
    resolveState: (agent) => {
      resolved.push(agent);
      if (options.resolveError) throw options.resolveError;
      return options.state;
    },
    writeRecord: async (id, record) => {
      writes.push({ id, record });
      if (options.writeError) throw options.writeError;
    },
  });
  return { tool, writes, resolved };
}

const baseExec = { agent: { session: { id: 's1' } } };

test('pstack_gate 工具定义：名称、常驻、描述与参数 schema', () => {
  const { tool } = setupTool({ state: gateState() });
  assert.equal(tool.name, 'pstack_gate');
  assert.equal(tool.resident, true);
  assert.equal(typeof tool.description, 'string');
  for (const keyword of ['status', 'declare_playbook', 'skill_required', 'playbook_declare', 'subagent_kickoff', 'write/edit/apply_patch', 'subagent/subagent_fork', 'worker.md']) {
    assert.ok(tool.description.includes(keyword), `description 应包含 ${keyword}`);
  }
  assert.equal(tool.parameters.type, 'object');
  assert.equal(tool.parameters.additionalProperties, false);
  assert.deepEqual([...tool.parameters.required], ['action']);
  assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ['action', 'playbook']);
  assert.equal(tool.parameters.properties.action.type, 'string');
  assert.deepEqual([...tool.parameters.properties.action.enum], ['status', 'declare_playbook']);
  assert.equal(tool.parameters.properties.playbook.type, 'string');
  assert.deepEqual([...tool.parameters.properties.playbook.enum], [...PLAYBOOKS]);
  assert.equal(tool.parameters.properties.playbook.enum.length, 22);
});

test('pstack_gate output.render 输出 JSON 文本', () => {
  const { tool } = setupTool({ state: gateState() });
  assert.deepEqual(tool.output.schema, {});
  assert.deepEqual(tool.output.render({}, { ok: true, count: 2 }), [{ type: 'text', text: '{"ok":true,"count":2}' }]);
  assert.deepEqual(tool.output.render({ action: 'status' }, null), [{ type: 'text', text: 'null' }]);
  assert.deepEqual(tool.output.render({}, ['a', 1]), [{ type: 'text', text: '["a",1]' }]);
});

test('status 动作返回激活会话的完整状态与缺项', async () => {
  const { tool, writes, resolved } = setupTool({ state: gateState({ skillLoaded: false, playbook: null }) });
  const result = await tool.execute({ action: 'status' }, baseExec);
  assert.deepEqual(result, {
    action: 'status',
    eligible: true,
    active: true,
    workflowEnabled: true,
    gateMode: 'follow',
    playbook: null,
    skillLoaded: false,
    playbooks: [...PLAYBOOKS],
    rules: [...GATE_RULES],
    missing: ['skill_required', 'playbook_declare'],
  });
  assert.equal(result.playbooks.length, 22);
  assert.deepEqual(result.rules, ['subagent_kickoff', 'playbook_declare', 'skill_required']);
  assert.deepEqual(writes, []);
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0], baseExec.agent);
});

test('status 动作在前置条件部分或全部满足时的 missing 输出', async () => {
  const both = setupTool({ state: gateState({ skillLoaded: true, playbook: 'feature' }) });
  const bothResult = await both.tool.execute({ action: 'status' }, baseExec);
  assert.equal(bothResult.skillLoaded, true);
  assert.equal(bothResult.playbook, 'feature');
  assert.deepEqual(bothResult.missing, []);
  const onlyPlaybook = setupTool({ state: gateState({ skillLoaded: false, playbook: 'feature' }) });
  assert.deepEqual((await onlyPlaybook.tool.execute({ action: 'status' }, baseExec)).missing, ['skill_required']);
  const onlySkill = setupTool({ state: gateState({ skillLoaded: true, playbook: null }) });
  assert.deepEqual((await onlySkill.tool.execute({ action: 'status' }, baseExec)).missing, ['playbook_declare']);
  assert.deepEqual(onlyPlaybook.writes, []);
});

test('status 动作在未激活或不合格会话时 missing 为空', async () => {
  const inactive = setupTool({ state: gateState({ active: false, workflowEnabled: false, skillLoaded: false, playbook: null }) });
  const inactiveResult = await inactive.tool.execute({ action: 'status' }, baseExec);
  assert.equal(inactiveResult.active, false);
  assert.equal(inactiveResult.workflowEnabled, false);
  assert.deepEqual(inactiveResult.missing, []);
  assert.equal(inactiveResult.playbooks.length, 22);
  const ineligible = setupTool({ state: gateState({ eligible: false, active: false, skillLoaded: false, playbook: null }) });
  const ineligibleResult = await ineligible.tool.execute({ action: 'status' }, baseExec);
  assert.equal(ineligibleResult.eligible, false);
  assert.equal(ineligibleResult.active, false);
  assert.deepEqual(ineligibleResult.missing, []);
  assert.deepEqual(inactive.writes, []);
});

test('declare_playbook 在门禁未激活或会话不合格时拒绝且不写记录', async () => {
  const inactive = setupTool({ state: gateState({ active: false, workflowEnabled: false }) });
  await assert.rejects(inactive.tool.execute({ action: 'declare_playbook', playbook: 'feature' }, baseExec), /Poteto 门禁未激活/);
  assert.deepEqual(inactive.writes, []);
  const ineligible = setupTool({ state: gateState({ eligible: false, active: false }) });
  await assert.rejects(ineligible.tool.execute({ action: 'declare_playbook', playbook: 'feature' }, baseExec), /Poteto 门禁未激活/);
  assert.deepEqual(ineligible.writes, []);
});

test('declare_playbook 拒绝非法或缺失的 playbook 且不写记录', async () => {
  for (const playbook of ['not-a-playbook', '', 'Feature', undefined, null, 42]) {
    const { tool, writes } = setupTool({ state: gateState({ skillLoaded: true }) });
    await assert.rejects(tool.execute({ action: 'declare_playbook', playbook }, baseExec), /未知 playbook/);
    assert.deepEqual(writes, []);
  }
  const { tool } = setupTool({ state: gateState({ skillLoaded: true }) });
  let message = '';
  try {
    await tool.execute({ action: 'declare_playbook', playbook: 'nope' }, baseExec);
  } catch (error) {
    message = error.message;
  }
  for (const name of PLAYBOOKS) assert.ok(message.includes(name), `错误信息应列出可选 playbook：${name}`);
});

test('declare_playbook 在门禁激活且名称合法时写记录并返回确认结果', async () => {
  const { tool, writes } = setupTool({ state: gateState({ skillLoaded: true, playbook: null, workflowEnabled: true }) });
  const result = await tool.execute({ action: 'declare_playbook', playbook: 'feature' }, baseExec);
  assert.deepEqual(writes, [
    { id: 's1', record: { workflowEnabled: true, skillLoaded: true, playbook: 'feature' } },
  ]);
  assert.deepEqual(result, {
    action: 'declare_playbook',
    accepted: true,
    playbook: 'feature',
    active: true,
    skillLoaded: true,
    missing: [],
  });
});

test('declare_playbook 在技能未加载时仍接受并报告缺项 skill_required', async () => {
  const { tool, writes } = setupTool({ state: gateState({ skillLoaded: false, playbook: null, workflowEnabled: false, gateMode: 'on' }) });
  const result = await tool.execute({ action: 'declare_playbook', playbook: 'bug-fix' }, baseExec);
  assert.deepEqual(writes, [
    { id: 's1', record: { workflowEnabled: false, skillLoaded: false, playbook: 'bug-fix' } },
  ]);
  assert.equal(result.accepted, true);
  assert.equal(result.playbook, 'bug-fix');
  assert.equal(result.active, true);
  assert.equal(result.skillLoaded, false);
  assert.deepEqual(result.missing, ['skill_required']);
});

test('declare_playbook 接受全部 22 个合法 playbook 并可覆盖已有申报', async () => {
  for (const playbook of PLAYBOOKS) {
    const { tool, writes } = setupTool({ state: gateState({ skillLoaded: true, playbook: 'eval' }) });
    const result = await tool.execute({ action: 'declare_playbook', playbook }, baseExec);
    assert.equal(result.accepted, true);
    assert.equal(result.playbook, playbook);
    assert.deepEqual(writes, [
      { id: 's1', record: { workflowEnabled: true, skillLoaded: true, playbook } },
    ]);
  }
});

test('pstack_gate 拒绝未知动作', async () => {
  const { tool, writes } = setupTool({ state: gateState() });
  await assert.rejects(tool.execute({ action: 'reset' }, baseExec), /pstack_gate 不支持的动作：reset/);
  await assert.rejects(tool.execute({}, baseExec), /pstack_gate 不支持的动作/);
  await assert.rejects(tool.execute(undefined, baseExec), /pstack_gate 不支持的动作/);
  assert.deepEqual(writes, []);
});

test('缺少 exec.agent.session 时报错', async () => {
  const { tool } = setupTool({ state: gateState() });
  for (const exec of [undefined, {}, { agent: {} }, { agent: { session: {} } }, { agent: { session: { id: '' } } }, { agent: { session: { id: 42 } } }]) {
    await assert.rejects(tool.execute({ action: 'status' }, exec), /缺少 exec.agent.session/);
  }
});

test('resolveState 抛错或返回空时报错', async () => {
  const throwing = setupTool({ resolveError: new Error('sidecar corrupt') });
  await assert.rejects(throwing.tool.execute({ action: 'status' }, baseExec), /无法读取门禁状态/);
  let message = '';
  try {
    await throwing.tool.execute({ action: 'declare_playbook', playbook: 'feature' }, baseExec);
  } catch (error) {
    message = error.message;
  }
  assert.ok(message.includes('无法读取门禁状态'));
  assert.ok(message.includes('sidecar corrupt'));
  assert.deepEqual(throwing.writes, []);
  const empty = setupTool({ state: undefined });
  await assert.rejects(empty.tool.execute({ action: 'status' }, baseExec), /resolveState 未返回状态/);
});

test('writeRecord 失败时 declare_playbook 向上抛出且不返回确认', async () => {
  const { tool, writes } = setupTool({ state: gateState({ skillLoaded: true }), writeError: new Error('disk full') });
  await assert.rejects(tool.execute({ action: 'declare_playbook', playbook: 'feature' }, baseExec), /disk full/);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].record.playbook, 'feature');
});
