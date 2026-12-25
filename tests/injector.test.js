import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  renderPotetoSkillContent,
  createPotetoSkillMessage,
  hasPotetoSkillMessage,
  gateContextKey,
  gateContextText,
  createGateContextMessage,
  hasGateContextMessage,
  createGateInjector,
} from '../lib/injector.js';

const SKILL_DIR = '/pkg/dist/pstack/skills/poteto-mode';
const WORKER_PATH = path.join(SKILL_DIR, 'worker.md');
const SKILL = {
  name: 'poteto-mode',
  content: '# Poteto mode\nFollow the playbook before writing.',
  resourceBase: { kind: 'directory', path: SKILL_DIR },
  provider: 'pstack-workflow',
};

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

function setupInjector(options = {}) {
  const writes = [];
  const loads = [];
  const logs = [];
  const skillDir = options.skillDir ?? SKILL_DIR;
  const state = options.state;
  let resolveImpl = options.resolveState ?? (() => state);
  const injector = createGateInjector({
    resolveState: (agent) => resolveImpl(agent),
    writeRecord: async (id, record) => {
      writes.push({ id, record });
      if (options.writeRecord) return options.writeRecord(id, record);
      return undefined;
    },
    loadSkill: async (args) => {
      loads.push(args);
      if (options.loadSkill) return options.loadSkill(args);
      return options.skill ?? SKILL;
    },
    skillDir,
    logger: { warn: (message) => logs.push(String(message)) },
  });
  return {
    injector,
    writes,
    loads,
    logs,
    skillDir,
    setResolve(next) {
      resolveImpl = next;
    },
  };
}

function makePayload(messages) {
  const session = { id: 's1', header: { cwd: '/work' } };
  const agent = { session };
  /** @type {any} */
  const payload = { agent, session, signal: 'signal-1' };
  if (messages !== undefined) payload.messages = messages;
  return payload;
}

/** @param {any} decision */
function nextWith(decision = { kind: 'continue' }) {
  return async () => decision;
}

test('renderPotetoSkillContent 渲染技能调用格式与不同资源根', () => {
  const directory = renderPotetoSkillContent(SKILL);
  assert.ok(directory.startsWith('<skill_content name="poteto-mode">'));
  assert.ok(directory.includes('<skill_resources>'));
  assert.ok(directory.includes(`Base directory for this skill: ${SKILL_DIR}`));
  assert.ok(directory.includes('Resolve relative paths mentioned by this skill against the base directory'));
  assert.ok(directory.includes('<skill_instructions>'));
  assert.ok(directory.includes(SKILL.content));
  assert.ok(directory.includes('</skill_instructions>'));
  assert.ok(directory.trimEnd().endsWith('</skill_content>'));
  const withHost = renderPotetoSkillContent({ ...SKILL, resourceBase: { kind: 'directory', path: SKILL_DIR, host: 'remote-box' } });
  assert.ok(withHost.includes(' on host "remote-box"'));
  const fromUrl = renderPotetoSkillContent({ ...SKILL, resourceBase: { kind: 'url', url: 'https://example.invalid/skills/poteto-mode' } });
  assert.ok(fromUrl.includes('Base URL for this skill: https://example.invalid/skills/poteto-mode'));
  const opaque = renderPotetoSkillContent({ ...SKILL, resourceBase: { kind: 'opaque', description: 'managed package' } });
  assert.ok(opaque.includes('Resources for this skill: managed package'));
  const managed = renderPotetoSkillContent({ content: 'body only' });
  assert.ok(managed.includes('Resources for this skill are managed by provider "pstack-workflow".'));
  const managedProvider = renderPotetoSkillContent({ content: 'x', provider: 'custom-provider' });
  assert.ok(managedProvider.includes('managed by provider "custom-provider"'));
  const fallbackName = renderPotetoSkillContent({ content: 'x' });
  assert.ok(fallbackName.startsWith('<skill_content name="poteto-mode">'));
});

test('renderPotetoSkillContent 转义技能名与资源路径中的特殊字符', () => {
  const rendered = renderPotetoSkillContent({
    name: 'poteto"mode',
    content: 'c',
    resourceBase: { kind: 'directory', path: '/a<b&c' },
  });
  assert.ok(rendered.startsWith('<skill_content name="poteto&quot;mode">'));
  assert.ok(rendered.includes('Base directory for this skill: /a&lt;b&amp;c'));
});

test('createPotetoSkillMessage 生成规范技能调用消息', () => {
  const message = createPotetoSkillMessage(SKILL);
  assert.equal(typeof message.id, 'string');
  assert.ok(message.id.length > 0);
  assert.equal(message.role, 'user');
  assert.equal(message.content.length, 1);
  assert.equal(message.content[0].type, 'text');
  assert.ok(message.content[0].text.includes('<skill_content name="poteto-mode">'));
  assert.ok(message.content[0].text.includes(SKILL.content));
  assert.deepEqual(message.source, { kind: 'skill-invocation', name: 'poteto-mode', form: 'instructions' });
  const second = createPotetoSkillMessage(SKILL);
  assert.notEqual(second.id, message.id);
});

test('hasPotetoSkillMessage 按 source.kind 与 name 识别', () => {
  const skillMessage = createPotetoSkillMessage(SKILL);
  assert.equal(hasPotetoSkillMessage([skillMessage]), true);
  assert.equal(hasPotetoSkillMessage([{ role: 'user', content: [] }, skillMessage]), true);
  assert.equal(hasPotetoSkillMessage([]), false);
  assert.equal(hasPotetoSkillMessage(undefined), false);
  assert.equal(hasPotetoSkillMessage(null), false);
  assert.equal(hasPotetoSkillMessage('not-an-array'), false);
  assert.equal(hasPotetoSkillMessage([{ source: { kind: 'skill-invocation', name: 'other' } }]), false);
  assert.equal(hasPotetoSkillMessage([{ source: { kind: 'other', name: 'poteto-mode' } }]), false);
  assert.equal(hasPotetoSkillMessage([{ role: 'user' }]), false);
});

test('gateContextKey 随 playbook 变化', () => {
  assert.equal(gateContextKey(gateState({ playbook: 'feature' })), 'feature');
  assert.equal(gateContextKey(gateState({ playbook: 'bug-fix' })), 'bug-fix');
  assert.equal(gateContextKey(gateState({ playbook: null })), '-');
  assert.equal(gateContextKey({}), '-');
  assert.equal(gateContextKey(undefined), '-');
});

test('gateContextText 包含三条规则、当前状态、可用动作与 worker 首行', () => {
  const undeclared = gateContextText(gateState({ playbook: null, skillLoaded: false }), WORKER_PATH);
  assert.ok(undeclared.includes('Poteto 门禁已激活'));
  assert.ok(undeclared.includes('subagent_kickoff'));
  assert.ok(undeclared.includes('playbook_declare'));
  assert.ok(undeclared.includes('skill_required'));
  assert.ok(undeclared.includes(`Read ${WORKER_PATH} before anything else.`));
  assert.ok(undeclared.includes('当前 playbook：未申报'));
  assert.ok(undeclared.includes('poteto-mode 技能：未加载'));
  assert.ok(undeclared.includes('pstack_gate'));
  assert.ok(undeclared.includes('status'));
  assert.ok(undeclared.includes('declare_playbook'));
  assert.ok(undeclared.includes('尚未申报 playbook'));
  assert.ok(!undeclared.includes('已通过 pstack_gate 申报'));
  const declared = gateContextText(gateState({ playbook: 'feature', skillLoaded: true }), WORKER_PATH);
  assert.ok(declared.includes('当前 playbook：feature'));
  assert.ok(declared.includes('poteto-mode 技能：已加载'));
  assert.ok(declared.includes('已通过 pstack_gate 申报 playbook feature'));
  assert.ok(!declared.includes('尚未申报 playbook'));
});

test('createGateContextMessage 与 hasGateContextMessage 按 key 去重', () => {
  const state = gateState({ playbook: 'feature', skillLoaded: true });
  const message = createGateContextMessage(state, 'feature', WORKER_PATH);
  assert.equal(typeof message.id, 'string');
  assert.equal(message.role, 'user');
  assert.equal(message.content.length, 1);
  assert.equal(message.content[0].type, 'text');
  assert.equal(message.content[0].text, gateContextText(state, WORKER_PATH));
  assert.deepEqual(message.source, { kind: 'pstack-workflow-gate', key: 'feature' });
  assert.equal(hasGateContextMessage([message], 'feature'), true);
  assert.equal(hasGateContextMessage([message], '-'), false);
  assert.equal(hasGateContextMessage([], 'feature'), false);
  assert.equal(hasGateContextMessage(undefined, 'feature'), false);
  assert.equal(hasGateContextMessage([{ source: { kind: 'pstack-workflow-gate', key: '-' } }], '-'), true);
  assert.equal(hasGateContextMessage([{ source: { kind: 'other', key: 'feature' } }], 'feature'), false);
});

test('注入器首次注入技能与上下文各一次，写入 seed 与 skillLoaded 并保留 decision 字段', async () => {
  const harness = setupInjector({ state: gateState({ hasRecord: false, skillLoaded: false }) });
  const payload = makePayload();
  const decision = { kind: 'continue', startsRequestSeries: true };
  const result = await harness.injector(payload, nextWith(decision));
  assert.notEqual(result, decision);
  assert.equal(result.kind, 'continue');
  assert.equal(result.startsRequestSeries, true);
  assert.equal(Array.isArray(result.messages), true);
  assert.equal(result.messages.length, 2);
  assert.equal(hasPotetoSkillMessage(result.messages), true);
  const skillMessage = result.messages.find((message) => message.source?.kind === 'skill-invocation');
  assert.ok(skillMessage.content[0].text.includes(SKILL.content));
  const contextMessage = result.messages[1];
  assert.deepEqual(contextMessage.source, { kind: 'pstack-workflow-gate', key: '-' });
  assert.ok(contextMessage.content[0].text.includes(`Read ${WORKER_PATH} before anything else.`));
  assert.ok(contextMessage.content[0].text.includes('poteto-mode 技能：已加载'));
  assert.equal(harness.loads.length, 1);
  assert.equal(harness.loads[0].agent, payload.agent);
  assert.equal(harness.loads[0].session, payload.agent.session);
  assert.equal(harness.loads[0].signal, 'signal-1');
  assert.deepEqual(harness.writes, [
    { id: 's1', record: { workflowEnabled: true, skillLoaded: false, playbook: null } },
    { id: 's1', record: { workflowEnabled: true, skillLoaded: true, playbook: null } },
  ]);
  assert.deepEqual(harness.logs, []);
});

test('注入器保留 decision 中原有消息于新消息之前', async () => {
  const harness = setupInjector({ state: gateState({ hasRecord: true, skillLoaded: false }) });
  const existing = { id: 'm0', role: 'user', content: [{ type: 'text', text: 'existing' }] };
  const decision = { kind: 'continue', messages: [existing] };
  const result = await harness.injector(makePayload(), nextWith(decision));
  assert.equal(result.messages.length, 3);
  assert.equal(result.messages[0], existing);
  assert.equal(hasPotetoSkillMessage(result.messages), true);
  assert.equal(hasGateContextMessage(result.messages, '-'), true);
  assert.equal(result.messages[1].source.kind, 'skill-invocation');
  assert.equal(result.messages[2].source.kind, 'pstack-workflow-gate');
});

test('注入器第二轮不重复注入，且不写记录；返回原 decision', async () => {
  const previousSkill = createPotetoSkillMessage(SKILL);
  const previousContext = createGateContextMessage(gateState({ playbook: null }), '-', WORKER_PATH);
  const harness = setupInjector({ state: gateState({ hasRecord: true, skillLoaded: true, playbook: null }) });
  const decision = { kind: 'continue' };
  const result = await harness.injector(makePayload([previousSkill, previousContext]), nextWith(decision));
  assert.equal(result, decision);
  assert.equal(harness.loads.length, 0);
  assert.deepEqual(harness.writes, []);
  assert.deepEqual(harness.logs, []);
});

test('payload 或 decision 已有技能消息时不再加载技能，但补齐上下文并持久化 skillLoaded', async () => {
  // 技能消息在 payload.messages 中，记录尚未标记 skillLoaded
  const payloadHarness = setupInjector({ state: gateState({ hasRecord: true, skillLoaded: false }) });
  const existingSkill = createPotetoSkillMessage(SKILL);
  const payloadDecision = { kind: 'continue' };
  const payloadResult = await payloadHarness.injector(makePayload([existingSkill]), nextWith(payloadDecision));
  assert.notEqual(payloadResult, payloadDecision);
  // 历史 payload.messages 只参与去重，不会被复制进 decision.messages；只追加缺失的上下文
  assert.equal(payloadResult.messages.length, 1);
  assert.equal(hasPotetoSkillMessage(payloadResult.messages), false);
  assert.equal(hasGateContextMessage(payloadResult.messages, '-'), true);
  assert.ok(payloadResult.messages[0].content[0].text.includes('poteto-mode 技能：已加载'));
  assert.equal(payloadHarness.loads.length, 0);
  assert.deepEqual(payloadHarness.writes, [
    { id: 's1', record: { workflowEnabled: true, skillLoaded: true, playbook: null } },
  ]);
  // 技能消息只在 decision.messages 中
  const decisionHarness = setupInjector({ state: gateState({ hasRecord: true, skillLoaded: true }) });
  const decisionWithSkill = { kind: 'continue', messages: [existingSkill] };
  const decisionResult = await decisionHarness.injector(makePayload(), nextWith(decisionWithSkill));
  assert.equal(decisionResult.messages.length, 2);
  assert.equal(decisionResult.messages[0], existingSkill);
  assert.equal(hasGateContextMessage(decisionResult.messages, '-'), true);
  assert.equal(decisionHarness.loads.length, 0);
  assert.deepEqual(decisionHarness.writes, []);
});

test('申报 playbook 后注入新 key 的状态上下文，不重复技能', async () => {
  const previousSkill = createPotetoSkillMessage(SKILL);
  const previousContext = createGateContextMessage(gateState({ playbook: null, skillLoaded: true }), '-', WORKER_PATH);
  const harness = setupInjector({ state: gateState({ hasRecord: true, skillLoaded: true, playbook: 'feature' }) });
  const decision = { kind: 'continue', messages: [previousSkill, previousContext] };
  const result = await harness.injector(makePayload(), nextWith(decision));
  assert.notEqual(result, decision);
  assert.equal(result.messages.length, 3);
  assert.equal(result.messages[0], previousSkill);
  assert.equal(result.messages[1], previousContext);
  const newContext = result.messages[2];
  assert.deepEqual(newContext.source, { kind: 'pstack-workflow-gate', key: 'feature' });
  assert.ok(newContext.content[0].text.includes('当前 playbook：feature'));
  assert.ok(newContext.content[0].text.includes('已通过 pstack_gate 申报 playbook feature'));
  assert.equal(hasGateContextMessage(result.messages, '-'), true);
  assert.equal(hasGateContextMessage(result.messages, 'feature'), true);
  assert.equal(harness.loads.length, 0);
  assert.deepEqual(harness.writes, []);
  // 旧消息只在 payload.messages 时，仍按新 key 只追加一条上下文
  const payloadHarness = setupInjector({ state: gateState({ hasRecord: true, skillLoaded: true, playbook: 'feature' }) });
  const payloadDecision = { kind: 'continue' };
  const payloadResult = await payloadHarness.injector(makePayload([previousSkill, previousContext]), nextWith(payloadDecision));
  assert.equal(payloadResult.messages.length, 1);
  assert.deepEqual(payloadResult.messages[0].source, { kind: 'pstack-workflow-gate', key: 'feature' });
  assert.equal(payloadHarness.loads.length, 0);
  assert.deepEqual(payloadHarness.writes, []);
});

test('技能加载失败只记日志，仍注入上下文且不阻断请求', async () => {
  const harness = setupInjector({
    state: gateState({ hasRecord: true, skillLoaded: false }),
    loadSkill: async () => { throw new Error('skill provider down'); },
  });
  const payload = makePayload();
  const decision = { kind: 'continue' };
  const result = await harness.injector(payload, nextWith(decision));
  assert.notEqual(result, decision);
  assert.equal(result.messages.length, 1);
  assert.equal(hasPotetoSkillMessage(result.messages), false);
  assert.equal(hasGateContextMessage(result.messages, '-'), true);
  assert.ok(result.messages[0].content[0].text.includes('poteto-mode 技能：未加载'));
  assert.deepEqual(harness.writes, []);
  assert.equal(harness.logs.length, 1);
  assert.ok(harness.logs[0].includes('加载 poteto-mode 技能失败'));
  assert.ok(harness.logs[0].includes('skill provider down'));
});

test('技能缺少字符串 content 时视为不可用并只记日志', async () => {
  const harness = setupInjector({
    state: gateState({ hasRecord: true, skillLoaded: false }),
    loadSkill: async () => ({ name: 'poteto-mode' }),
  });
  const decision = { kind: 'continue' };
  const result = await harness.injector(makePayload(), nextWith(decision));
  assert.equal(result.messages.length, 1);
  assert.equal(hasPotetoSkillMessage(result.messages), false);
  assert.equal(hasGateContextMessage(result.messages, '-'), true);
  assert.deepEqual(harness.writes, []);
  assert.equal(harness.logs.length, 1);
  assert.ok(harness.logs[0].includes('技能不可用（缺少内容）'));
});

test('写记录失败只记日志，仍完成本轮注入', async () => {
  const harness = setupInjector({
    state: gateState({ hasRecord: false, skillLoaded: false }),
    writeRecord: () => { throw new Error('disk full'); },
  });
  const decision = { kind: 'continue' };
  const result = await harness.injector(makePayload(), nextWith(decision));
  assert.notEqual(result, decision);
  assert.equal(result.messages.length, 2);
  assert.equal(hasPotetoSkillMessage(result.messages), true);
  assert.equal(hasGateContextMessage(result.messages, '-'), true);
  assert.equal(harness.writes.length, 2);
  assert.equal(harness.logs.length, 2);
  assert.ok(harness.logs.some((line) => line.includes('写入会话 seed 记录失败')));
  assert.ok(harness.logs.some((line) => line.includes('写入 skillLoaded 标记失败')));
});

test('状态读取失败时记日志并原样返回 decision', async () => {
  const harness = setupInjector({ state: gateState() });
  harness.setResolve(() => { throw new Error('state boom'); });
  const decision = { kind: 'continue', messages: [] };
  const result = await harness.injector(makePayload(), nextWith(decision));
  assert.equal(result, decision);
  assert.equal(harness.loads.length, 0);
  assert.deepEqual(harness.writes, []);
  assert.equal(harness.logs.length, 1);
  assert.ok(harness.logs[0].includes('门禁状态注入失败'));
  assert.ok(harness.logs[0].includes('state boom'));
});

test('不合格会话不 seed、不注入、不加载技能', async () => {
  const harness = setupInjector({ state: gateState({ eligible: false, active: false, hasRecord: false, workflowEnabled: false }) });
  const decision = { kind: 'continue' };
  const result = await harness.injector(makePayload(), nextWith(decision));
  assert.equal(result, decision);
  assert.equal(harness.loads.length, 0);
  assert.deepEqual(harness.writes, []);
  assert.deepEqual(harness.logs, []);
});

test('合格但门禁未激活的会话仅 seed 记录，不注入', async () => {
  const harness = setupInjector({ state: gateState({ active: false, hasRecord: false, workflowEnabled: false, skillLoaded: false }) });
  const decision = { kind: 'continue' };
  const result = await harness.injector(makePayload(), nextWith(decision));
  assert.equal(result, decision);
  assert.equal(harness.loads.length, 0);
  assert.deepEqual(harness.writes, [
    { id: 's1', record: { workflowEnabled: false, skillLoaded: false, playbook: null } },
  ]);
  assert.deepEqual(harness.logs, []);
});

test('next 返回 reject 时原样返回且不读取状态', async () => {
  const harness = setupInjector({ state: gateState({ hasRecord: false }) });
  harness.setResolve(() => { throw new Error('resolveState should not be called'); });
  const decision = { kind: 'reject', reason: 'blocked upstream' };
  const result = await harness.injector(makePayload(), nextWith(decision));
  assert.equal(result, decision);
  assert.equal(harness.loads.length, 0);
  assert.deepEqual(harness.writes, []);
  assert.deepEqual(harness.logs, []);
});

test('缺少 agent.session 时原样返回 decision', async () => {
  const harness = setupInjector({ state: gateState({ hasRecord: false }) });
  const decision = { kind: 'continue', messages: [{ id: 'm0' }] };
  const result = await harness.injector({}, nextWith(decision));
  assert.equal(result, decision);
  assert.equal(harness.loads.length, 0);
  assert.deepEqual(harness.writes, []);
  assert.deepEqual(harness.logs, []);
  const result2 = await harness.injector({ agent: {} }, nextWith(decision));
  assert.equal(result2, decision);
});

test('保留 decision 的其他字段（无 messages 字段时补入 messages）', async () => {
  const harness = setupInjector({ state: gateState({ hasRecord: true, skillLoaded: true }) });
  const decision = { kind: 'continue', startsRequestSeries: true, metadata: { trace: 'abc' } };
  const result = await harness.injector(makePayload([createPotetoSkillMessage(SKILL)]), nextWith(decision));
  assert.notEqual(result, decision);
  assert.equal(result.kind, 'continue');
  assert.equal(result.startsRequestSeries, true);
  assert.deepEqual(result.metadata, { trace: 'abc' });
  assert.equal(result.messages.length, 1);
  assert.equal(hasGateContextMessage(result.messages, '-'), true);
  assert.equal(harness.loads.length, 0);
});

/** 构造带会话可见历史的 session：events 下标即 seq，surface.nodes 为可见 seq 集合。 */
function historySession(events, visible) {
  return {
    id: 's1',
    header: { cwd: '/work' },
    seq: events.length,
    ...(visible === undefined ? {} : { surface: { nodes: new Set(visible) } }),
    eventAt: (seq) => events[seq],
  };
}

function historyPayload(session, messages = []) {
  const agent = { session };
  return { agent, session, signal: 'signal-1', messages };
}

test('跨 step 通过会话可见历史去重：当前 step 消息为空时不再重复注入', async () => {
  const previousSkill = createPotetoSkillMessage(SKILL);
  const previousContext = createGateContextMessage(gateState({ playbook: null }), '-', WORKER_PATH);
  const session = historySession([
    { type: 'user/message', data: previousSkill },
    { type: 'user/message', data: previousContext },
  ], [0, 1]);
  const harness = setupInjector({ state: gateState({ hasRecord: true, skillLoaded: true, playbook: null }) });
  const decision = { kind: 'continue' };
  const result = await harness.injector(historyPayload(session), nextWith(decision));
  assert.equal(result, decision);
  assert.equal(harness.loads.length, 0);
  assert.deepEqual(harness.writes, []);
  assert.deepEqual(harness.logs, []);
});

test('可见历史已有技能与旧 key 上下文时，只注入新 playbook 的上下文一次', async () => {
  const previousSkill = createPotetoSkillMessage(SKILL);
  const previousContext = createGateContextMessage(gateState({ playbook: null, skillLoaded: true }), '-', WORKER_PATH);
  const session = historySession([
    { type: 'user/message', data: previousSkill },
    { type: 'user/message', data: previousContext },
  ], [0, 1]);
  const harness = setupInjector({ state: gateState({ hasRecord: true, skillLoaded: true, playbook: 'feature' }) });
  const decision = { kind: 'continue' };
  const result = await harness.injector(historyPayload(session), nextWith(decision));
  assert.notEqual(result, decision);
  assert.equal(result.messages.length, 1);
  assert.deepEqual(result.messages[0].source, { kind: 'pstack-workflow-gate', key: 'feature' });
  assert.ok(result.messages[0].content[0].text.includes('当前 playbook：feature'));
  assert.equal(harness.loads.length, 0);
  assert.deepEqual(harness.writes, []);
});

test('已从可见 surface 裁剪掉的技能消息会重新注入，仍可见的门禁上下文不重复', async () => {
  const previousSkill = createPotetoSkillMessage(SKILL);
  const previousContext = createGateContextMessage(gateState({ playbook: null }), '-', WORKER_PATH);
  const session = historySession([
    { type: 'user/message', data: previousSkill },
    { type: 'user/message', data: previousContext },
  ], [1]);
  const harness = setupInjector({ state: gateState({ hasRecord: true, skillLoaded: true, playbook: null }) });
  const decision = { kind: 'continue' };
  const result = await harness.injector(historyPayload(session), nextWith(decision));
  assert.notEqual(result, decision);
  assert.equal(result.messages.length, 1);
  assert.equal(hasPotetoSkillMessage(result.messages), true);
  assert.equal(hasGateContextMessage(result.messages, '-'), false);
  assert.equal(harness.loads.length, 1);
  assert.deepEqual(harness.writes, [
    { id: 's1', record: { workflowEnabled: true, skillLoaded: true, playbook: null } },
  ]);
});

test('可见历史已有技能但 sidecar 未标记时，不重复加载技能并补齐 skillLoaded 与上下文', async () => {
  const previousSkill = createPotetoSkillMessage(SKILL);
  const session = historySession([{ type: 'user/message', data: previousSkill }], [0]);
  const harness = setupInjector({ state: gateState({ hasRecord: true, skillLoaded: false, playbook: null }) });
  const decision = { kind: 'continue' };
  const result = await harness.injector(historyPayload(session), nextWith(decision));
  assert.notEqual(result, decision);
  assert.equal(result.messages.length, 1);
  assert.deepEqual(result.messages[0].source, { kind: 'pstack-workflow-gate', key: '-' });
  assert.ok(result.messages[0].content[0].text.includes('poteto-mode 技能：已加载'));
  assert.equal(harness.loads.length, 0);
  assert.deepEqual(harness.writes, [
    { id: 's1', record: { workflowEnabled: true, skillLoaded: true, playbook: null } },
  ]);
});

test('历史读取失败时忽略历史，仍按当前 step 消息完成注入', async () => {
  const session = {
    id: 's1',
    header: { cwd: '/work' },
    seq: 2,
    eventAt: () => { throw new Error('history unavailable'); },
  };
  const harness = setupInjector({ state: gateState({ hasRecord: true, skillLoaded: false, playbook: null }) });
  const decision = { kind: 'continue' };
  const result = await harness.injector(historyPayload(session), nextWith(decision));
  assert.notEqual(result, decision);
  assert.equal(result.messages.length, 2);
  assert.equal(hasPotetoSkillMessage(result.messages), true);
  assert.equal(hasGateContextMessage(result.messages, '-'), true);
  assert.equal(harness.loads.length, 1);
  assert.deepEqual(harness.logs, []);
});
