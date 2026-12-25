import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  POTETO_SKILL_NAME,
  GATE_ERROR_NAME,
  GATE_DENIED_CODE,
  GATE_RULES,
  WRITE_TOOLS,
  SUBAGENT_TOOLS,
  potetoSupportsPreset,
  resolveGate,
  expectedWorkerFirstLine,
  missingWritePreconditions,
  evaluateGuard,
} from '../lib/gate.js';
import { PLAYBOOKS } from '../lib/playbooks.js';
import {
  SESSION_DOMAIN_NAME,
  SESSION_DOMAIN_VERSION,
  SESSION_TABLE,
  parseSessionRecord,
  sessionDomainSpec,
  openSessionStore,
} from '../lib/session-store.js';

const SKILL_DIR = '/pkg/dist/pstack/skills/poteto-mode';
const EXPECTED_FIRST_LINE = expectedWorkerFirstLine(SKILL_DIR);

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

test('门禁常量值', () => {
  assert.equal(POTETO_SKILL_NAME, 'poteto-mode');
  assert.equal(GATE_ERROR_NAME, 'PstackWorkflowGateError');
  assert.equal(GATE_DENIED_CODE, 'PSWG_GATE_DENIED');
  assert.deepEqual([...GATE_RULES], ['subagent_kickoff', 'playbook_declare', 'skill_required']);
  assert.deepEqual([...WRITE_TOOLS].sort(), ['apply_patch', 'edit', 'write']);
  assert.deepEqual([...SUBAGENT_TOOLS].sort(), ['subagent', 'subagent_fork']);
  assert.equal(PLAYBOOKS.length, 22);
});

test('potetoSupportsPreset：仅 minimal/chat 不支持', () => {
  assert.equal(potetoSupportsPreset(undefined), true);
  assert.equal(potetoSupportsPreset('standard'), true);
  assert.equal(potetoSupportsPreset('full'), true);
  assert.equal(potetoSupportsPreset(''), true);
  assert.equal(potetoSupportsPreset('minimal'), false);
  assert.equal(potetoSupportsPreset('chat'), false);
});

test('resolveGate：预设门槛与子代理来源使会话不合格且门禁不激活', () => {
  for (const preset of ['minimal', 'chat']) {
    const state = resolveGate({ preset, origin: undefined, record: undefined, settings: { potetoDefault: true, gateMode: 'on' } });
    assert.equal(state.eligible, false);
    assert.equal(state.active, false);
    assert.equal(state.workflowEnabled, true);
    assert.equal(state.hasRecord, false);
  }
  const subagent = resolveGate({ preset: 'standard', origin: 'subagent', record: undefined, settings: { potetoDefault: true, gateMode: 'on' } });
  assert.equal(subagent.eligible, false);
  assert.equal(subagent.active, false);
  const standard = resolveGate({ preset: 'standard', origin: undefined, record: undefined, settings: { potetoDefault: true, gateMode: 'follow' } });
  assert.equal(standard.eligible, true);
  assert.equal(standard.active, true);
  const noPreset = resolveGate({ preset: undefined, origin: undefined, record: undefined, settings: { potetoDefault: false, gateMode: 'follow' } });
  assert.equal(noPreset.eligible, true);
});

test('resolveGate：gateMode follow/on/off 与工作流开关组合', () => {
  // 默认值：无记录时 workflowEnabled 取 settings.potetoDefault，gateMode 缺省为 follow
  const bare = resolveGate({});
  assert.deepEqual(bare, {
    eligible: true,
    active: false,
    workflowEnabled: false,
    gateMode: 'follow',
    playbook: null,
    skillLoaded: false,
    hasRecord: false,
  });
  // follow：跟随会话工作流
  assert.equal(resolveGate({ settings: { potetoDefault: true, gateMode: 'follow' } }).active, true);
  assert.equal(resolveGate({ settings: { potetoDefault: false, gateMode: 'follow' } }).active, false);
  assert.equal(
    resolveGate({ record: { workflowEnabled: true, skillLoaded: false, playbook: null }, settings: { potetoDefault: false, gateMode: 'follow' } }).active,
    true,
  );
  assert.equal(
    resolveGate({ record: { workflowEnabled: false, skillLoaded: false, playbook: null }, settings: { potetoDefault: true, gateMode: 'follow' } }).active,
    false,
  );
  // on：始终开启（仍受资格限制）
  assert.equal(resolveGate({ settings: { potetoDefault: false, gateMode: 'on' } }).active, true);
  assert.equal(
    resolveGate({ record: { workflowEnabled: false, skillLoaded: false, playbook: null }, settings: { potetoDefault: false, gateMode: 'on' } }).active,
    true,
  );
  assert.equal(resolveGate({ preset: 'minimal', settings: { potetoDefault: true, gateMode: 'on' } }).active, false);
  assert.equal(resolveGate({ origin: 'subagent', settings: { potetoDefault: true, gateMode: 'on' } }).active, false);
  // off：始终关闭
  assert.equal(resolveGate({ settings: { potetoDefault: true, gateMode: 'off' } }).active, false);
  assert.equal(
    resolveGate({ record: { workflowEnabled: true, skillLoaded: true, playbook: 'feature' }, settings: { potetoDefault: true, gateMode: 'off' } }).active,
    false,
  );
});

test('resolveGate：记录字段覆盖默认值并原样回传 playbook/skillLoaded/hasRecord', () => {
  const record = { workflowEnabled: true, skillLoaded: true, playbook: 'feature' };
  const state = resolveGate({ preset: 'standard', origin: 'user', record, settings: { potetoDefault: false, gateMode: 'follow' } });
  assert.deepEqual(state, {
    eligible: true,
    active: true,
    workflowEnabled: true,
    gateMode: 'follow',
    playbook: 'feature',
    skillLoaded: true,
    hasRecord: true,
  });
  const noRecord = resolveGate({ settings: { potetoDefault: true, gateMode: 'follow' } });
  assert.equal(noRecord.hasRecord, false);
  assert.equal(noRecord.playbook, null);
  assert.equal(noRecord.skillLoaded, false);
  const inactive = resolveGate({ record: { workflowEnabled: false, skillLoaded: false, playbook: 'eval' }, settings: { potetoDefault: false, gateMode: 'follow' } });
  assert.equal(inactive.active, false);
  assert.equal(inactive.playbook, 'eval');
  assert.equal(inactive.skillLoaded, false);
  assert.equal(inactive.hasRecord, true);
});

test('expectedWorkerFirstLine 与 missingWritePreconditions', () => {
  assert.equal(EXPECTED_FIRST_LINE, `Read ${path.join(SKILL_DIR, 'worker.md')} before anything else.`);
  assert.deepEqual(missingWritePreconditions(gateState({ skillLoaded: false, playbook: null })), ['skill_required', 'playbook_declare']);
  assert.deepEqual(missingWritePreconditions(gateState({ skillLoaded: true, playbook: null })), ['playbook_declare']);
  assert.deepEqual(missingWritePreconditions(gateState({ skillLoaded: false, playbook: 'feature' })), ['skill_required']);
  assert.deepEqual(missingWritePreconditions(gateState({ skillLoaded: true, playbook: 'feature' })), []);
  assert.deepEqual(missingWritePreconditions(gateState({ skillLoaded: true, playbook: 'not-a-playbook' })), ['playbook_declare']);
  assert.deepEqual(missingWritePreconditions(gateState({ skillLoaded: false, playbook: '' })), ['skill_required', 'playbook_declare']);
  assert.deepEqual(missingWritePreconditions(undefined), ['skill_required', 'playbook_declare']);
});

test('evaluateGuard：状态读取失败、空状态或门禁未激活时放行（失败开放）', () => {
  const writeExec = { name: 'write', arguments: { path: 'a.txt' }, agent: {} };
  assert.equal(evaluateGuard(writeExec, () => { throw new Error('sidecar failed'); }, { skillDir: SKILL_DIR }), undefined);
  assert.equal(evaluateGuard(writeExec, () => undefined, { skillDir: SKILL_DIR }), undefined);
  assert.equal(evaluateGuard(writeExec, () => null, { skillDir: SKILL_DIR }), undefined);
  assert.equal(evaluateGuard(writeExec, () => gateState({ active: false, skillLoaded: false, playbook: null }), { skillDir: SKILL_DIR }), undefined);
  assert.equal(evaluateGuard(writeExec, () => gateState({ eligible: false, active: false, skillLoaded: false, playbook: null }), { skillDir: SKILL_DIR }), undefined);
});

test('evaluateGuard：write/edit/apply_patch 在缺少前置条件时拒绝并给出原因', () => {
  for (const toolName of ['write', 'edit', 'apply_patch']) {
    const exec = { name: toolName, arguments: {}, agent: {} };
    const rejection = evaluateGuard(exec, () => gateState({ skillLoaded: false, playbook: null }), { skillDir: SKILL_DIR });
    assert.ok(rejection, `${toolName} 应被拒绝`);
    assert.deepEqual(rejection.info, { name: GATE_ERROR_NAME, code: GATE_DENIED_CODE });
    assert.ok(rejection.reason.includes(toolName));
    assert.ok(rejection.reason.includes('skill_required'));
    assert.ok(rejection.reason.includes('playbook_declare'));
    assert.ok(rejection.reason.includes('pstack_gate'));
    assert.ok(rejection.reason.includes('declare_playbook'));
    assert.ok(rejection.reason.includes('不要绕过门禁'));
  }
  // 仅缺 playbook
  const missingPlaybook = evaluateGuard(
    { name: 'write', arguments: {}, agent: {} },
    () => gateState({ skillLoaded: true, playbook: null }),
    { skillDir: SKILL_DIR },
  );
  assert.ok(missingPlaybook);
  assert.ok(missingPlaybook.reason.includes('缺少规则 playbook_declare'));
  assert.ok(!missingPlaybook.reason.includes('skill_required'));
  // 仅缺技能
  const missingSkill = evaluateGuard(
    { name: 'edit', arguments: {}, agent: {} },
    () => gateState({ skillLoaded: false, playbook: 'feature' }),
    { skillDir: SKILL_DIR },
  );
  assert.ok(missingSkill);
  assert.ok(missingSkill.reason.includes('缺少规则 skill_required'));
  assert.ok(!missingSkill.reason.includes('playbook_declare'));
  // 非法 playbook 视为未申报
  const invalidPlaybook = evaluateGuard(
    { name: 'apply_patch', arguments: {}, agent: {} },
    () => gateState({ skillLoaded: true, playbook: 'bogus' }),
    { skillDir: SKILL_DIR },
  );
  assert.ok(invalidPlaybook);
  assert.ok(invalidPlaybook.reason.includes('playbook_declare'));
});

test('evaluateGuard：write/edit/apply_patch 在前置条件满足时放行', () => {
  for (const toolName of ['write', 'edit', 'apply_patch']) {
    assert.equal(
      evaluateGuard(
        { name: toolName, arguments: {}, agent: {} },
        () => gateState({ skillLoaded: true, playbook: 'feature' }),
        { skillDir: SKILL_DIR },
      ),
      undefined,
    );
  }
});

test('evaluateGuard：subagent/subagent_fork 首行精确匹配时通过（含 CRLF 与多行）', () => {
  const variants = [
    EXPECTED_FIRST_LINE,
    `${EXPECTED_FIRST_LINE}\n\nYou are a worker. Follow the playbook.`,
    `${EXPECTED_FIRST_LINE}\r\nsecond line`,
  ];
  for (const toolName of ['subagent', 'subagent_fork']) {
    for (const prompt of variants) {
      assert.equal(
        evaluateGuard(
          { name: toolName, arguments: { prompt }, agent: {} },
          () => gateState({ skillLoaded: false, playbook: null }),
          { skillDir: SKILL_DIR },
        ),
        undefined,
        `${toolName} 应接受合法首行：${JSON.stringify(prompt)}`,
      );
    }
  }
});

test('evaluateGuard：subagent 首行错误、尾随空白、多行位置错误时拒绝', () => {
  const prompts = [
    `Read ${SKILL_DIR}/worker.md.`,
    `${EXPECTED_FIRST_LINE} `,
    ` ${EXPECTED_FIRST_LINE}`,
    `hello\n${EXPECTED_FIRST_LINE}`,
    `read ${EXPECTED_FIRST_LINE}`,
    '',
  ];
  for (const toolName of ['subagent', 'subagent_fork']) {
    for (const prompt of prompts) {
      const rejection = evaluateGuard(
        { name: toolName, arguments: { prompt }, agent: {} },
        () => gateState({ skillLoaded: true, playbook: 'feature' }),
        { skillDir: SKILL_DIR },
      );
      assert.ok(rejection, `${toolName} 应拒绝非法 prompt：${JSON.stringify(prompt)}`);
      assert.deepEqual(rejection.info, { name: GATE_ERROR_NAME, code: GATE_DENIED_CODE });
      assert.ok(rejection.reason.includes(toolName));
      assert.ok(rejection.reason.includes('subagent_kickoff'));
      assert.ok(rejection.reason.includes(EXPECTED_FIRST_LINE));
    }
  }
});

test('evaluateGuard：subagent 缺少 prompt 或非字符串 prompt 时拒绝', () => {
  const execs = [
    { name: 'subagent', arguments: {}, agent: {} },
    { name: 'subagent', arguments: undefined, agent: {} },
    { name: 'subagent_fork', agent: {} },
    { name: 'subagent', arguments: { prompt: 42 }, agent: {} },
    { name: 'subagent', arguments: { prompt: null }, agent: {} },
    { name: 'subagent', arguments: { prompt: [EXPECTED_FIRST_LINE] }, agent: {} },
    { name: 'subagent', arguments: { prompt: { text: EXPECTED_FIRST_LINE } }, agent: {} },
  ];
  for (const exec of execs) {
    const rejection = evaluateGuard(exec, () => gateState(), { skillDir: SKILL_DIR });
    assert.ok(rejection, `${exec.name} 应拒绝：${JSON.stringify(exec.arguments)}`);
    assert.ok(rejection.reason.includes('subagent_kickoff'));
    assert.ok(rejection.reason.includes(EXPECTED_FIRST_LINE));
  }
});

test('evaluateGuard：只读工具、pstack_gate、ask_user 与其他工具不被拦截', () => {
  const readOnlyState = () => gateState({ skillLoaded: false, playbook: null });
  const toolNames = ['read', 'glob', 'grep', 'bash', 'run_code', 'pstack_gate', 'ask_user', 'todo_write', 'unknown_tool'];
  for (const name of toolNames) {
    assert.equal(
      evaluateGuard({ name, arguments: { prompt: 'not the worker line' }, agent: {} }, readOnlyState, { skillDir: SKILL_DIR }),
      undefined,
      `${name} 不应被拦截`,
    );
  }
});

test('evaluateGuard：resolveState 读取到 agent 并只调用一次', () => {
  const seen = [];
  const agent = { session: { id: 's1' } };
  const result = evaluateGuard(
    { name: 'read', arguments: {}, agent },
    (value) => {
      seen.push(value);
      return gateState();
    },
    { skillDir: SKILL_DIR },
  );
  assert.equal(result, undefined);
  assert.deepEqual(seen, [agent]);
});

test('parseSessionRecord 校验并返回仅含三个字段的新对象', () => {
  const input = { workflowEnabled: true, skillLoaded: false, playbook: null, extra: 'dropped' };
  const parsed = parseSessionRecord(input);
  assert.deepEqual(parsed, { workflowEnabled: true, skillLoaded: false, playbook: null });
  assert.notEqual(parsed, input);
  assert.equal('extra' in parsed, false);
  assert.deepEqual(parseSessionRecord({ workflowEnabled: false, skillLoaded: true, playbook: 'feature' }), {
    workflowEnabled: false,
    skillLoaded: true,
    playbook: 'feature',
  });
  for (const playbook of PLAYBOOKS) {
    assert.equal(parseSessionRecord({ workflowEnabled: true, skillLoaded: true, playbook }).playbook, playbook);
  }
});

test('parseSessionRecord 拒绝非对象、缺字段、类型错误与非法 playbook', () => {
  for (const value of [null, undefined, [], 'session', 42]) {
    assert.throws(() => parseSessionRecord(value), /会话记录必须是 JSON 对象/);
  }
  for (const key of ['workflowEnabled', 'skillLoaded', 'playbook']) {
    const record = { workflowEnabled: true, skillLoaded: false, playbook: null };
    delete record[key];
    assert.throws(() => parseSessionRecord(record), new RegExp(`缺少字段：${key}`));
  }
  assert.throws(() => parseSessionRecord({ workflowEnabled: 'yes', skillLoaded: false, playbook: null }), /workflowEnabled 必须是布尔值/);
  assert.throws(() => parseSessionRecord({ workflowEnabled: true, skillLoaded: 1, playbook: null }), /skillLoaded 必须是布尔值/);
  assert.throws(() => parseSessionRecord({ workflowEnabled: true, skillLoaded: false, playbook: 'not-a-playbook' }), /playbook 必须是/);
  assert.throws(() => parseSessionRecord({ workflowEnabled: true, skillLoaded: false, playbook: 42 }), /playbook 必须是/);
  assert.throws(() => parseSessionRecord({ workflowEnabled: true, skillLoaded: false, playbook: '' }), /playbook 必须是/);
});

test('sessionDomainSpec 声明 pstack_workflow 域与 sessions 表', () => {
  assert.equal(SESSION_DOMAIN_NAME, 'pstack_workflow');
  assert.equal(SESSION_DOMAIN_VERSION, 1);
  assert.equal(SESSION_TABLE, 'sessions');
  assert.equal(sessionDomainSpec.name, 'pstack_workflow');
  assert.equal(sessionDomainSpec.version, 1);
  assert.equal(sessionDomainSpec.layout, 'per-record');
  assert.equal(sessionDomainSpec.tables.sessions.valueSchema.parse, parseSessionRecord);
  assert.deepEqual(Object.keys(sessionDomainSpec.tables), ['sessions']);
});

test('openSessionStore 使用 storageDomain.open 读取/写入/校验/关闭', async () => {
  /** @type {any} */
  const calls = { spec: null, tableName: null, closed: false };
  const records = new Map();
  const fakeTable = {
    get: (id) => records.get(id),
    put: async (id, record) => { records.set(id, record); },
  };
  const storageDomain = {
    async open(spec) {
      calls.spec = spec;
      return {
        table(name) {
          calls.tableName = name;
          return fakeTable;
        },
        async close() {
          calls.closed = true;
        },
      };
    },
  };
  const store = await openSessionStore(storageDomain);
  assert.equal(calls.spec.name, 'pstack_workflow');
  assert.equal(calls.tableName, 'sessions');
  assert.equal(store.get('missing'), undefined);
  await store.put('s1', { workflowEnabled: true, skillLoaded: false, playbook: null });
  assert.deepEqual(store.get('s1'), { workflowEnabled: true, skillLoaded: false, playbook: null });
  await assert.rejects(store.put('s2', { workflowEnabled: true, skillLoaded: false, playbook: 'nope' }), /playbook 必须是/);
  assert.equal(store.get('s2'), undefined);
  await store.put('s1', { workflowEnabled: true, skillLoaded: true, playbook: 'feature' });
  assert.deepEqual(store.get('s1'), { workflowEnabled: true, skillLoaded: true, playbook: 'feature' });
  await store.close();
  assert.equal(calls.closed, true);
});
