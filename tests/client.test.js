import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const CLIENT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'client.js');
const CLIENT_SOURCE = readFileSync(CLIENT_PATH, 'utf8');

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
  };
}

/** @param {Function} fetchImpl */
function loadClientDefinition(fetchImpl) {
  /** @type {any} */
  let definition = null;
  const modules = [];
  const timerCalls = [];
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(value) {
          modules.push(value);
          definition = value;
        },
      },
    },
    fetch: fetchImpl,
    // 记录沙箱里的定时器调用，用于断言客户端不使用定时轮询。
    setInterval() {
      timerCalls.push({ type: 'setInterval' });
      return 0;
    },
    setTimeout() {
      timerCalls.push({ type: 'setTimeout' });
      return 0;
    },
  };
  vm.runInNewContext(CLIENT_SOURCE, sandbox, { filename: CLIENT_PATH });
  return { definition, modules, timerCalls };
}

function createFakeReact() {
  const runtime = {
    /** @type {any[]} */
    hooks: [],
    /** @type {any[]} */
    deps: [],
    /** @type {any[]} */
    cleanups: [],
    /** @type {any[]} */
    pending: [],
    index: 0,
    /** @type {any} */
    component: null,
    /** @type {any} */
    props: {},
    /** @type {any} */
    tree: null,
    renderCount: 0,
    cleanupRuns: 0,
  };
  function createElement(type, props, ...children) {
    return { type, props: props ?? {}, children };
  }
  function useState(initial) {
    const slot = runtime.index;
    runtime.index += 1;
    if (!(slot in runtime.hooks)) {
      runtime.hooks[slot] = initial;
    }
    const setState = (next) => {
      const value = typeof next === 'function' ? next(runtime.hooks[slot]) : next;
      if (Object.is(value, runtime.hooks[slot])) return;
      runtime.hooks[slot] = value;
      render();
    };
    return [runtime.hooks[slot], setState];
  }
  function useEffect(effect, deps) {
    const slot = runtime.index;
    runtime.index += 1;
    runtime.pending.push({ slot, effect, deps });
  }
  function render() {
    if (runtime.component === null) return;
    runtime.renderCount += 1;
    runtime.index = 0;
    runtime.pending = [];
    runtime.tree = runtime.component(runtime.props);
    const effects = runtime.pending;
    runtime.pending = [];
    for (const item of effects) {
      const previous = runtime.deps[item.slot];
      const changed = previous === undefined
        || !Array.isArray(item.deps)
        || previous.length !== item.deps.length
        || item.deps.some((dep, index) => !Object.is(dep, previous[index]));
      if (!changed) continue;
      runtime.deps[item.slot] = item.deps;
      if (typeof runtime.cleanups[item.slot] === 'function') runtime.cleanups[item.slot]();
      const cleanup = item.effect();
      runtime.cleanups[item.slot] = typeof cleanup === 'function' ? cleanup : undefined;
    }
  }
  function mount(component, props = {}) {
    runtime.component = component;
    runtime.props = props;
    render();
  }
  function updateProps(props) {
    runtime.props = props;
    render();
  }
  function unmount() {
    runtime.component = null;
    runtime.props = {};
    for (const cleanup of runtime.cleanups) {
      if (typeof cleanup === 'function') {
        runtime.cleanupRuns += 1;
        cleanup();
      }
    }
    runtime.cleanups = [];
    runtime.tree = null;
  }
  return {
    React: { createElement, useState, useEffect },
    mount,
    updateProps,
    unmount,
    getTree: () => runtime.tree,
    getRenderCount: () => runtime.renderCount,
    getCleanupRuns: () => runtime.cleanupRuns,
  };
}

/** @param {{ dictionary?: string, sessionBinding?: Function }} [options] */
function createFakeCtx({ dictionary = 'zh', sessionBinding } = {}) {
  const calls = {
    effects: [],
    localeRegistrations: [],
    localeDisposers: [],
    boundNamespaces: [],
    slotInjections: [],
    slotRegistrations: [],
    slotDisposers: [],
    sessionBindingCalls: [],
    localeDisposed: false,
    slotDisposed: false,
  };
  const sessions = {
    binding(sessionId) {
      calls.sessionBindingCalls.push(sessionId);
      return typeof sessionBinding === 'function' ? sessionBinding(sessionId) : undefined;
    },
  };
  /** @type {any} */
  const ctx = {
    effect(fn, label) {
      const disposer = fn();
      calls.effects.push({ label, disposer });
      return disposer;
    },
    locale: {
      register(namespace, dictionaries) {
        calls.localeRegistrations.push({ namespace, dictionaries });
        const disposer = () => { calls.localeDisposed = true; };
        calls.localeDisposers.push(disposer);
        return disposer;
      },
      bind(namespace) {
        calls.boundNamespaces.push(namespace);
        return (key) => {
          const registration = calls.localeRegistrations[0];
          const dict = registration?.dictionaries?.[dictionary];
          if (dict && typeof dict[key] === 'string') return dict[key];
          return key;
        };
      },
    },
    slots: {
      inject(name, callback) {
        calls.slotInjections.push(name);
        return callback();
      },
      register(slot, component) {
        calls.slotRegistrations.push({ slot, component });
        const disposer = () => { calls.slotDisposed = true; };
        calls.slotDisposers.push(disposer);
        return disposer;
      },
    },
    sessions,
  };
  return { ctx, calls };
}

/** @param {{ fetchImpl?: any, dictionary?: string, sessionBinding?: Function }} [options] */
function createHarness(options = {}) {
  const { fetchImpl, dictionary = 'zh', sessionBinding } = options;
  const fetchCalls = [];
  const impl = fetchImpl ?? (async () => jsonResponse(200, { ok: true, settings: { potetoDefault: false, gateMode: 'follow' } }));
  const { definition, modules, timerCalls } = loadClientDefinition((url, init) => {
    fetchCalls.push({ url, init });
    return impl(url, init);
  });
  const requiredModules = [];
  const fakeReact = createFakeReact();
  const requireFn = (name) => {
    requiredModules.push(name);
    if (name === 'react') return fakeReact.React;
    throw new Error(`unexpected require: ${name}`);
  };
  const mod = definition.factory(requireFn);
  const { ctx, calls } = createFakeCtx({ dictionary, sessionBinding });
  mod.apply(ctx);
  return { definition, modules, mod, requiredModules, fakeReact, ctx, calls, fetchCalls, timerCalls };
}

async function flush() {
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  await new Promise((resolve) => { setTimeout(resolve, 0); });
}

function collectNodes(node, out) {
  if (node === null || node === undefined || typeof node === 'boolean') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectNodes(child, out);
    return out;
  }
  if (typeof node === 'object') {
    if (typeof node.type === 'string') out.push(node);
    if (Array.isArray(node.children)) {
      for (const child of node.children) collectNodes(child, out);
    }
  }
  return out;
}

function findAll(tree, predicate) {
  return collectNodes(tree, []).filter(predicate);
}

function findOne(tree, predicate) {
  return findAll(tree, predicate)[0];
}

function textOf(node) {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node !== null && typeof node === 'object' && Array.isArray(node.children)) return node.children.map(textOf).join('');
  return '';
}

function switchOf(tree) {
  return findOne(tree, (node) => node.type === 'button' && node.props.role === 'switch');
}

function radiosOf(tree) {
  return findAll(tree, (node) => node.type === 'input' && node.props.type === 'radio');
}

function statusTextOf(tree) {
  const status = findOne(tree, (node) => node.props.role === 'status');
  return status === undefined ? undefined : textOf(status);
}

function slotRegistrationOf(harness, name) {
  return harness.calls.slotRegistrations.find((entry) => entry.slot.name === name);
}

function mountSection(harness) {
  const registration = slotRegistrationOf(harness, 'settings.section');
  assert.ok(registration, '缺少 settings.section 槽注册');
  const component = registration.component;
  assert.equal(typeof component, 'function');
  harness.fakeReact.mount(component);
  return component;
}

function statusComponentOf(harness) {
  const registration = slotRegistrationOf(harness, 'conversation.view');
  assert.ok(registration, '缺少 conversation.view 槽注册');
  const component = registration.component;
  assert.equal(typeof component, 'function');
  return component;
}

function mountStatusView(harness, sessionId) {
  const component = statusComponentOf(harness);
  harness.fakeReact.mount(component, { sessionId });
  return component;
}

function sessionStatusResponse(status) {
  return jsonResponse(200, { ok: true, status });
}

function deferred() {
  let resolve = (value) => { void value; };
  let reject = (reason) => { void reason; };
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeEventSource() {
  /** @type {any} */
  let currentChange;
  /** @type {any} */
  let snapshotError = null;
  let unsubscribeThrows = false;
  const state = {
    listeners: [],
    subscribeCalls: 0,
    unsubscribeCalls: 0,
    snapshotCalls: 0,
  };
  const eventSource = {
    getSnapshot() {
      state.snapshotCalls += 1;
      if (snapshotError !== null) throw snapshotError;
      if (currentChange === undefined) return { revision: state.listeners.length };
      return { revision: state.listeners.length, change: currentChange };
    },
    subscribe(listener) {
      state.subscribeCalls += 1;
      state.listeners.push(listener);
      return function () {
        state.unsubscribeCalls += 1;
        const index = state.listeners.indexOf(listener);
        if (index !== -1) state.listeners.splice(index, 1);
        if (unsubscribeThrows) throw new Error('unsubscribe failed');
      };
    },
  };
  return {
    eventSource,
    state,
    setChange(change) {
      currentChange = change;
    },
    setSnapshotError(error) {
      snapshotError = error;
    },
    setUnsubscribeThrows(value) {
      unsubscribeThrows = value === true;
    },
    emit(change) {
      if (change !== undefined) currentChange = change;
      for (const listener of state.listeners.slice()) listener();
    },
  };
}

function statusEntriesOf(tree) {
  const list = findOne(tree, (node) => node.type === 'dl');
  if (list === undefined) return {};
  const terms = findAll(list, (node) => node.type === 'dt');
  const values = findAll(list, (node) => node.type === 'dd');
  assert.equal(terms.length, values.length);
  const entries = {};
  terms.forEach((term, index) => {
    entries[textOf(term)] = textOf(values[index]);
  });
  return entries;
}

test('client.js 通过 window.__ModuleLoader__ 注册模块且仅依赖 react、注入 slots/locale/sessions', () => {
  const harness = createHarness();
  assert.equal(harness.modules.length, 1);
  assert.equal(harness.definition.id, 'dsh-pstack-workflow');
  assert.equal(typeof harness.definition.factory, 'function');
  assert.deepEqual(harness.requiredModules, ['react']);
  assert.deepEqual([...harness.mod.inject], ['slots', 'locale', 'sessions']);
  assert.equal(typeof harness.mod.apply, 'function');
});

test('apply 注册 locale 命名空间与 settings.section、conversation.view 槽并返回 disposer', () => {
  const harness = createHarness();
  const { calls } = harness;
  assert.deepEqual(calls.effects.map((entry) => entry.label), ['pstack-workflow: locale']);
  assert.equal(calls.localeRegistrations.length, 1);
  const registration = calls.localeRegistrations[0];
  assert.equal(registration.namespace, 'pstack-workflow');
  const zhKeys = [
    'nav', 'sectionTitle', 'potetoDefaultLabel', 'potetoDefaultHelp', 'gateModeLabel', 'gateModeHelp',
    'gateModeFollow', 'gateModeOn', 'gateModeOff', 'saving', 'saveSuccess', 'saveFailed', 'loadFailed',
    'statusTab', 'statusTitle', 'statusLoading', 'statusUnrecorded', 'statusRetry', 'statusRefreshFailed',
    'statusWorkflowActive', 'statusWorkflowEnabled', 'statusGateMode', 'statusGateEffective',
    'statusSkillLoaded', 'statusPlaybook', 'statusActive', 'statusInactive', 'statusOn', 'statusOff',
    'statusEffective', 'statusNotEffective', 'statusLoaded', 'statusNotLoaded', 'statusNotDeclared',
    'statusGateModeUnknown',
  ];
  for (const key of zhKeys) {
    assert.equal(typeof registration.dictionaries.zh[key], 'string', `zh.${key}`);
    assert.equal(typeof registration.dictionaries.en[key], 'string', `en.${key}`);
    assert.ok(registration.dictionaries.zh[key].length > 0, `zh.${key} 非空`);
    assert.ok(registration.dictionaries.en[key].length > 0, `en.${key} 非空`);
  }
  assert.equal(registration.dictionaries.zh.nav, 'pstack 工作流');
  assert.equal(registration.dictionaries.en.nav, 'pstack workflow');
  assert.equal(registration.dictionaries.zh.statusTab, 'pstack 状态');
  assert.equal(registration.dictionaries.en.statusTab, 'pstack status');
  assert.deepEqual(calls.boundNamespaces, ['pstack-workflow']);
  assert.deepEqual(calls.slotInjections, ['settings.section', 'conversation.view']);
  assert.equal(calls.slotRegistrations.length, 2);
  const settingsRegistration = calls.slotRegistrations[0];
  const { slot: settingsSlot } = settingsRegistration;
  assert.equal(settingsSlot.name, 'settings.section');
  assert.equal(settingsSlot.id, 'pstack-workflow');
  assert.equal(settingsSlot.order, 30);
  assert.equal(settingsSlot.locale, 'pstack-workflow');
  assert.equal(typeof settingsSlot.label, 'function');
  assert.equal(settingsSlot.label(), 'pstack 工作流');
  // AC-1：会话视图槽 conversation.view 注册，排在现有内置视图（最大 order 40）之后
  const viewRegistration = calls.slotRegistrations[1];
  const { slot: viewSlot } = viewRegistration;
  assert.equal(viewSlot.name, 'conversation.view');
  assert.equal(viewSlot.id, 'pstack-status');
  assert.equal(viewSlot.order, 50);
  assert.equal(viewSlot.locale, 'pstack-workflow');
  assert.equal(typeof viewSlot.label, 'function');
  assert.equal(viewSlot.label(), 'pstack 状态');
  assert.equal(typeof viewRegistration.component, 'function');
  // 注册回调返回的 disposer 可由宿主调用，且 apply 通过 ctx.effect 持有 locale disposer
  assert.equal(typeof calls.effects[0].disposer, 'function');
  assert.equal(calls.localeDisposers[0], calls.effects[0].disposer);
  assert.equal(typeof calls.slotDisposers[0], 'function');
  assert.equal(typeof calls.slotDisposers[1], 'function');
  calls.localeDisposers[0]();
  assert.equal(calls.localeDisposed, true);
  calls.slotDisposers[0]();
  calls.slotDisposers[1]();
  assert.equal(calls.slotDisposed, true);
  // 英文 locale 绑定下槽标签使用英文文案
  const enHarness = createHarness({ dictionary: 'en' });
  assert.equal(enHarness.calls.slotRegistrations[0].slot.label(), 'pstack workflow');
  assert.equal(enHarness.calls.slotRegistrations[1].slot.label(), 'pstack status');
});

test('SettingsSection 挂载后加载设置并渲染开关与三个门禁选项', async () => {
  const harness = createHarness({
    fetchImpl: async (url) => {
      assert.equal(url, '/api/pstack-workflow/settings');
      return jsonResponse(200, { ok: true, settings: { potetoDefault: true, gateMode: 'on' } });
    },
  });
  mountSection(harness);
  let tree = harness.fakeReact.getTree();
  let button = switchOf(tree);
  assert.ok(button);
  // 加载完成前控件禁用
  assert.equal(button.props.disabled, true);
  assert.equal(button.props['aria-checked'], false);
  assert.equal(harness.fetchCalls.length, 1);
  assert.equal(harness.fetchCalls[0].url, '/api/pstack-workflow/settings');
  assert.equal(harness.fetchCalls[0].init.headers.accept, 'application/json');
  await flush();
  tree = harness.fakeReact.getTree();
  button = switchOf(tree);
  assert.equal(button.props.disabled, false);
  assert.equal(button.props['aria-checked'], true);
  assert.equal(button.props.type, 'button');
  const radios = radiosOf(tree);
  assert.deepEqual(radios.map((node) => node.props.value), ['follow', 'on', 'off']);
  assert.deepEqual(radios.map((node) => node.props.checked), [false, true, false]);
  assert.ok(radios.every((node) => node.props.disabled === false));
  assert.ok(radios.every((node) => node.props.name === 'pstack-workflow-gate-mode'));
  const text = textOf(tree);
  assert.ok(text.includes('pstack 工作流设置'));
  assert.ok(text.includes('新会话默认开启工作流'));
  assert.ok(text.includes('门禁默认行为'));
  assert.ok(text.includes('跟随会话工作流'));
  assert.ok(text.includes('始终开启'));
  assert.ok(text.includes('始终关闭'));
  assert.equal(statusTextOf(tree), '');
});

test('点击开关立即 PUT 完整设置并显示保存成功', async () => {
  const calls = [];
  const harness = createHarness({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (init?.method === 'PUT') {
        const body = JSON.parse(init.body);
        return jsonResponse(200, { ok: true, settings: body });
      }
      return jsonResponse(200, { ok: true, settings: { potetoDefault: false, gateMode: 'follow' } });
    },
  });
  mountSection(harness);
  await flush();
  let tree = harness.fakeReact.getTree();
  assert.equal(switchOf(tree).props['aria-checked'], false);
  switchOf(tree).props.onClick();
  await flush();
  tree = harness.fakeReact.getTree();
  assert.equal(switchOf(tree).props['aria-checked'], true);
  assert.equal(switchOf(tree).props.disabled, false);
  const putCall = calls.find((call) => call.init?.method === 'PUT');
  assert.ok(putCall);
  assert.equal(putCall.url, '/api/pstack-workflow/settings');
  assert.deepEqual(JSON.parse(putCall.init.body), { potetoDefault: true, gateMode: 'follow' });
  assert.equal(putCall.init.headers['Content-Type'], 'application/json');
  assert.equal(putCall.init.headers.accept, 'application/json');
  assert.equal(statusTextOf(tree), '已保存');
});

test('选择门禁模式单选项保存包含 potetoDefault 的完整设置', async () => {
  const calls = [];
  const harness = createHarness({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (init?.method === 'PUT') {
        const body = JSON.parse(init.body);
        return jsonResponse(200, { ok: true, settings: body });
      }
      return jsonResponse(200, { ok: true, settings: { potetoDefault: true, gateMode: 'follow' } });
    },
  });
  mountSection(harness);
  await flush();
  let tree = harness.fakeReact.getTree();
  let onRadio = radiosOf(tree).find((node) => node.props.value === 'on');
  assert.ok(onRadio);
  assert.equal(onRadio.props.checked, false);
  onRadio.props.onChange();
  await flush();
  tree = harness.fakeReact.getTree();
  onRadio = radiosOf(tree).find((node) => node.props.value === 'on');
  assert.equal(onRadio.props.checked, true);
  assert.deepEqual(radiosOf(tree).map((node) => node.props.checked), [false, true, false]);
  const putCalls = calls.filter((call) => call.init?.method === 'PUT');
  assert.equal(putCalls.length, 1);
  assert.deepEqual(JSON.parse(putCalls[0].init.body), { potetoDefault: true, gateMode: 'on' });
  assert.equal(statusTextOf(tree), '已保存');
});

test('加载失败时展示错误文案并保持控件禁用', async () => {
  const cases = [
    [jsonResponse(500, { ok: false, error: '服务错误' }), '加载设置失败: 服务错误'],
    [{ ok: false, status: 500, async json() { return {}; } }, '加载设置失败: HTTP 500'],
    [jsonResponse(200, { ok: false }), '加载设置失败'],
  ];
  for (const [response, expected] of cases) {
    const harness = createHarness({ fetchImpl: async () => response });
    mountSection(harness);
    await flush();
    const tree = harness.fakeReact.getTree();
    const status = statusTextOf(tree);
    assert.ok(status.includes(expected), `期望包含 ${expected}，实际为 ${status}`);
    const button = switchOf(tree);
    assert.equal(button.props.disabled, true);
    assert.equal(button.props['aria-checked'], false);
    assert.ok(radiosOf(tree).every((node) => node.props.disabled === true));
  }
});

test('保存失败时显示错误并保留上次成功值', async () => {
  const putCalls = [];
  const harness = createHarness({
    fetchImpl: async (url, init) => {
      if (init?.method === 'PUT') {
        putCalls.push({ url, init });
        return jsonResponse(500, { ok: false, error: '写入失败' });
      }
      return jsonResponse(200, { ok: true, settings: { potetoDefault: false, gateMode: 'follow' } });
    },
  });
  mountSection(harness);
  await flush();
  switchOf(harness.fakeReact.getTree()).props.onClick();
  await flush();
  const tree = harness.fakeReact.getTree();
  // 回滚/保留上次成功值：仍为 false
  assert.equal(switchOf(tree).props['aria-checked'], false);
  assert.equal(switchOf(tree).props.disabled, false);
  const status = statusTextOf(tree);
  assert.ok(status.includes('保存失败'));
  assert.ok(status.includes('写入失败'));
  assert.equal(putCalls.length, 1);
  assert.deepEqual(JSON.parse(putCalls[0].init.body), { potetoDefault: true, gateMode: 'follow' });
});

test('服务端返回非法设置值时归一化为默认值展示', async () => {
  const harness = createHarness({
    fetchImpl: async () => jsonResponse(200, { ok: true, settings: { potetoDefault: 'yes', gateMode: 'bogus' } }),
  });
  mountSection(harness);
  await flush();
  const tree = harness.fakeReact.getTree();
  assert.equal(switchOf(tree).props['aria-checked'], false);
  assert.deepEqual(radiosOf(tree).map((node) => node.props.checked), [true, false, false]);
  assert.equal(statusTextOf(tree), '');
});

test('卸载时运行 effect 清理，迟到响应不抛错也不继续渲染', async () => {
  let release = (value) => { void value; };
  const pending = new Promise((resolve) => { release = resolve; });
  const harness = createHarness({ fetchImpl: async () => pending });
  mountSection(harness);
  const rendersWhileMounted = harness.fakeReact.getRenderCount();
  harness.fakeReact.unmount();
  assert.equal(harness.fakeReact.getCleanupRuns(), 1);
  release(jsonResponse(200, { ok: true, settings: { potetoDefault: true, gateMode: 'on' } }));
  await flush();
  assert.equal(harness.fakeReact.getTree(), null);
  assert.equal(harness.fakeReact.getRenderCount(), rendersWhileMounted);
  assert.doesNotThrow(() => harness.fakeReact.unmount());
});
test('StatusView 挂载即按会话 id 请求状态接口并显示加载态', async () => {
  const pending = deferred();
  const harness = createHarness({ fetchImpl: async () => pending.promise });
  const sessionId = 'sess/1 a?b=c';
  mountStatusView(harness, sessionId);
  const tree = harness.fakeReact.getTree();
  const section = findOne(tree, (node) => node.type === 'section');
  assert.ok(section);
  assert.equal(section.props['aria-label'], 'pstack 工作流状态');
  assert.ok(findOne(tree, (node) => node.type === 'h2'));
  const status = findOne(tree, (node) => node.props.role === 'status');
  assert.ok(status);
  assert.equal(status.props['aria-live'], 'polite');
  assert.equal(textOf(status), '正在读取会话状态…');
  assert.deepEqual(statusEntriesOf(tree), {});
  assert.equal(harness.fetchCalls.length, 1);
  assert.equal(harness.fetchCalls[0].url, '/api/pstack-workflow/session?id=' + encodeURIComponent(sessionId));
  assert.equal(harness.fetchCalls[0].init.headers.accept, 'application/json');
  assert.equal(harness.timerCalls.length, 0);
  const rendersWhileMounted = harness.fakeReact.getRenderCount();
  harness.fakeReact.unmount();
  pending.resolve(sessionStatusResponse({
    sessionId, workflowEnabled: true, gateMode: 'follow', active: true, playbook: 'implement', skillLoaded: true,
  }));
  await flush();
  assert.equal(harness.fakeReact.getTree(), null);
  assert.equal(harness.fakeReact.getRenderCount(), rendersWhileMounted);
});

test('StatusView 成功响应展示六项状态字段与中文取值', async () => {
  const harness = createHarness({
    fetchImpl: async () => sessionStatusResponse({
      sessionId: 'sess-1', workflowEnabled: true, gateMode: 'on', active: true, playbook: 'implement', skillLoaded: true,
    }),
  });
  mountStatusView(harness, 'sess-1');
  await flush();
  const tree = harness.fakeReact.getTree();
  assert.deepEqual(statusEntriesOf(tree), {
    '工作流激活': '已激活',
    '会话工作流开关': '已开启',
    '门禁模式': '始终开启',
    '门禁是否生效': '已生效',
    'poteto-mode 技能': '已加载',
    '当前阶段（playbook）': 'implement',
  });
  assert.equal(findOne(tree, (node) => node.props.role === 'status'), undefined);
  assert.equal(findOne(tree, (node) => node.type === 'button'), undefined);
  assert.equal(harness.fetchCalls.length, 1);
  assert.equal(harness.timerCalls.length, 0);
});

test('StatusView 展示各门禁模式、未激活组合与未申报 playbook', async () => {
  const cases = [
    ['follow', '跟随会话工作流'],
    ['on', '始终开启'],
    ['off', '始终关闭'],
  ];
  for (const [gateMode, gateLabel] of cases) {
    const harness = createHarness({
      fetchImpl: async () => sessionStatusResponse({
        sessionId: 'sess-1', workflowEnabled: true, gateMode, active: false, playbook: null, skillLoaded: false,
      }),
    });
    mountStatusView(harness, 'sess-1');
    await flush();
    const entries = statusEntriesOf(harness.fakeReact.getTree());
    assert.equal(entries['工作流激活'], '未激活', `gateMode=${gateMode}`);
    assert.equal(entries['会话工作流开关'], '已开启', `gateMode=${gateMode}`);
    assert.equal(entries['门禁模式'], gateLabel, `gateMode=${gateMode}`);
    assert.equal(entries['门禁是否生效'], '未生效', `gateMode=${gateMode}`);
    assert.equal(entries['poteto-mode 技能'], '未加载', `gateMode=${gateMode}`);
    assert.equal(entries['当前阶段（playbook）'], '未申报', `gateMode=${gateMode}`);
  }
});

test('StatusView 对非法或缺失字段按未激活、未知与未申报归一化', async () => {
  const cases = [
    { workflowEnabled: 'yes', gateMode: 'bogus', active: 1, playbook: '', skillLoaded: 'true' },
    {},
    { workflowEnabled: true, gateMode: null, active: false, playbook: 42, skillLoaded: false },
  ];
  for (const status of cases) {
    const harness = createHarness({ fetchImpl: async () => sessionStatusResponse(status) });
    mountStatusView(harness, 'sess-1');
    await flush();
    const entries = statusEntriesOf(harness.fakeReact.getTree());
    assert.equal(entries['工作流激活'], '未激活', JSON.stringify(status));
    assert.equal(entries['会话工作流开关'], status.workflowEnabled === true ? '已开启' : '已关闭', JSON.stringify(status));
    assert.equal(entries['门禁模式'], '未知', JSON.stringify(status));
    assert.equal(entries['门禁是否生效'], '未生效', JSON.stringify(status));
    assert.equal(entries['poteto-mode 技能'], '未加载', JSON.stringify(status));
    assert.equal(entries['当前阶段（playbook）'], '未申报', JSON.stringify(status));
  }
});

test('StatusView 在 404 时显示无记录未启用状态', async () => {
  const harness = createHarness({ fetchImpl: async () => jsonResponse(404, { ok: false, error: '未找到会话' }) });
  mountStatusView(harness, 'missing');
  await flush();
  const tree = harness.fakeReact.getTree();
  const status = findOne(tree, (node) => node.props.role === 'status');
  assert.ok(status);
  assert.equal(status.props['aria-live'], 'polite');
  assert.equal(textOf(status), '该会话没有 pstack 工作流记录（未启用）');
  assert.deepEqual(statusEntriesOf(tree), {});
  assert.equal(findOne(tree, (node) => node.type === 'button'), undefined);
});

test('StatusView 在 500、网络失败与非法响应时显示错误详情与重试按钮', async () => {
  const cases = [
    {
      name: '500 错误详情',
      fetchImpl: async () => jsonResponse(500, { ok: false, error: '服务错误' }),
      expected: '读取会话状态失败: 服务错误',
    },
    {
      name: '500 无错误体',
      fetchImpl: async () => jsonResponse(500, {}),
      expected: '读取会话状态失败: HTTP 500',
    },
    {
      name: '网络失败',
      fetchImpl: async () => { throw new Error('network down'); },
      expected: '读取会话状态失败: network down',
    },
    {
      name: '网络失败无详情',
      fetchImpl: async () => { throw new Error(''); },
      expected: '读取会话状态失败',
    },
    {
      name: '200 且 ok:false 带错误详情',
      fetchImpl: async () => jsonResponse(200, { ok: false, error: '会话不可用' }),
      expected: '读取会话状态失败: 会话不可用',
    },
    {
      name: '200 且 ok:false 无错误详情',
      fetchImpl: async () => jsonResponse(200, { ok: false }),
      expected: '读取会话状态失败: HTTP 200',
    },
    {
      name: '200 且缺少 status',
      fetchImpl: async () => jsonResponse(200, { ok: true }),
      expected: '读取会话状态失败: HTTP 200',
    },
  ];
  for (const item of cases) {
    const harness = createHarness({ fetchImpl: item.fetchImpl });
    mountStatusView(harness, 'sess-1');
    await flush();
    const tree = harness.fakeReact.getTree();
    const status = findOne(tree, (node) => node.props.role === 'status');
    assert.ok(status, item.name);
    assert.equal(textOf(status), item.expected, item.name);
    const retry = findOne(tree, (node) => node.type === 'button');
    assert.ok(retry, item.name);
    assert.equal(retry.props.type, 'button', item.name);
    assert.equal(textOf(retry), '重试', item.name);
    assert.deepEqual(statusEntriesOf(tree), {}, item.name);
  }
});

test('StatusView 点击重试后重新请求并恢复展示', async () => {
  let attempt = 0;
  const events = createFakeEventSource();
  const harness = createHarness({
    sessionBinding: () => ({ eventSource: events.eventSource }),
    fetchImpl: async () => {
      attempt += 1;
      if (attempt === 1) return jsonResponse(500, { ok: false, error: '暂时不可用' });
      return sessionStatusResponse({
        sessionId: 'sess-1', workflowEnabled: true, gateMode: 'follow', active: true, playbook: 'investigate', skillLoaded: true,
      });
    },
  });
  mountStatusView(harness, 'sess-1');
  await flush();
  let tree = harness.fakeReact.getTree();
  assert.equal(textOf(findOne(tree, (node) => node.props.role === 'status')), '读取会话状态失败: 暂时不可用');
  assert.equal(events.state.subscribeCalls, 1);
  const retry = findOne(tree, (node) => node.type === 'button');
  assert.ok(retry);
  retry.props.onClick();
  tree = harness.fakeReact.getTree();
  assert.equal(textOf(findOne(tree, (node) => node.props.role === 'status')), '正在读取会话状态…');
  await flush();
  tree = harness.fakeReact.getTree();
  assert.equal(harness.fetchCalls.length, 2);
  assert.equal(harness.fetchCalls[1].url, '/api/pstack-workflow/session?id=sess-1');
  assert.equal(statusTextOf(tree), undefined);
  const entries = statusEntriesOf(tree);
  assert.equal(entries['工作流激活'], '已激活');
  assert.equal(entries['当前阶段（playbook）'], 'investigate');
  assert.equal(findOne(tree, (node) => node.type === 'button'), undefined);
  assert.equal(events.state.subscribeCalls, 2);
  assert.equal(events.state.unsubscribeCalls, 1);
  assert.equal(harness.timerCalls.length, 0);
});

test('StatusView 订阅会话事件源并在事件触发后刷新界面', async () => {
  const events = createFakeEventSource();
  let revision = 0;
  const harness = createHarness({
    sessionBinding: (sessionId) => {
      assert.equal(sessionId, 'sess-1');
      return { eventSource: events.eventSource };
    },
    fetchImpl: async () => {
      revision += 1;
      if (revision === 1) {
        return sessionStatusResponse({
          sessionId: 'sess-1', workflowEnabled: true, gateMode: 'follow', active: true, playbook: 'implement', skillLoaded: true,
        });
      }
      return sessionStatusResponse({
        sessionId: 'sess-1', workflowEnabled: true, gateMode: 'on', active: false, playbook: null, skillLoaded: false,
      });
    },
  });
  mountStatusView(harness, 'sess-1');
  await flush();
  assert.deepEqual(harness.calls.sessionBindingCalls, ['sess-1']);
  assert.equal(events.state.subscribeCalls, 1);
  assert.equal(events.state.unsubscribeCalls, 0);
  let entries = statusEntriesOf(harness.fakeReact.getTree());
  assert.equal(entries['工作流激活'], '已激活');
  assert.equal(entries['当前阶段（playbook）'], 'implement');
  assert.equal(harness.fetchCalls.length, 1);
  events.emit();
  await flush();
  assert.equal(harness.fetchCalls.length, 2);
  assert.equal(harness.fetchCalls[1].url, '/api/pstack-workflow/session?id=sess-1');
  entries = statusEntriesOf(harness.fakeReact.getTree());
  assert.equal(entries['工作流激活'], '未激活');
  assert.equal(entries['门禁模式'], '始终开启');
  assert.equal(entries['当前阶段（playbook）'], '未申报');
  harness.fakeReact.unmount();
  assert.equal(events.state.unsubscribeCalls, 1);
  assert.equal(events.state.listeners.length, 0);
  assert.equal(harness.timerCalls.length, 0);
});

test('StatusView 仅对含 durable 条目的事件变化重新读取并忽略 transient 分片', async () => {
  const events = createFakeEventSource();
  let request = 0;
  const harness = createHarness({
    sessionBinding: () => ({ eventSource: events.eventSource }),
    fetchImpl: async () => {
      request += 1;
      return sessionStatusResponse({
        sessionId: 'sess-1', workflowEnabled: true, gateMode: 'follow', active: true,
        playbook: request === 1 ? 'implement' : 'review', skillLoaded: true,
      });
    },
  });
  mountStatusView(harness, 'sess-1');
  await flush();
  assert.equal(harness.fetchCalls.length, 1);
  // 仅含 transient 流式分片的 append 不算会话事件变化
  events.emit({ kind: 'append', entries: [{ type: 'transient', event: 'assistant/live-chunk' }] });
  events.emit({ kind: 'append', entries: [{ type: 'transient' }, { type: 'transient' }] });
  await flush();
  assert.equal(harness.fetchCalls.length, 1);
  assert.equal(events.state.snapshotCalls, 2);
  assert.equal(statusEntriesOf(harness.fakeReact.getTree())['当前阶段（playbook）'], 'implement');
  // durable 条目（type === 'event'）触发重新读取
  events.emit({ kind: 'append', entries: [{ type: 'event' }] });
  await flush();
  assert.equal(harness.fetchCalls.length, 2);
  assert.equal(statusEntriesOf(harness.fakeReact.getTree())['当前阶段（playbook）'], 'review');
  // 混合条目含 durable 时同样触发
  events.emit({ kind: 'append', entries: [{ type: 'transient' }, { type: 'event' }] });
  await flush();
  assert.equal(harness.fetchCalls.length, 3);
  assert.equal(harness.timerCalls.length, 0);
});

test('StatusView 对 settle-assistant 仅在带 entry 时触发重新读取', async () => {
  const events = createFakeEventSource();
  let request = 0;
  const harness = createHarness({
    sessionBinding: () => ({ eventSource: events.eventSource }),
    fetchImpl: async () => {
      request += 1;
      return sessionStatusResponse({
        sessionId: 'sess-1', workflowEnabled: true, gateMode: 'follow', active: true,
        playbook: request === 1 ? 'implement' : 'plan', skillLoaded: true,
      });
    },
  });
  mountStatusView(harness, 'sess-1');
  await flush();
  assert.equal(harness.fetchCalls.length, 1);
  // 无 entry 或 entry 为 null 的 settle-assistant 不触发
  events.emit({ kind: 'settle-assistant' });
  events.emit({ kind: 'settle-assistant', entry: null });
  await flush();
  assert.equal(harness.fetchCalls.length, 1);
  assert.equal(statusEntriesOf(harness.fakeReact.getTree())['当前阶段（playbook）'], 'implement');
  // 带 entry 的 settle-assistant 触发
  events.emit({ kind: 'settle-assistant', entry: { type: 'event' } });
  await flush();
  assert.equal(harness.fetchCalls.length, 2);
  assert.equal(statusEntriesOf(harness.fakeReact.getTree())['当前阶段（playbook）'], 'plan');
  assert.equal(harness.timerCalls.length, 0);
});

test('StatusView 在 change 缺失或 getSnapshot 抛错时仍按相关变化重新读取', async () => {
  const events = createFakeEventSource();
  let request = 0;
  const harness = createHarness({
    sessionBinding: () => ({ eventSource: events.eventSource }),
    fetchImpl: async () => {
      request += 1;
      return sessionStatusResponse({
        sessionId: 'sess-1', workflowEnabled: true, gateMode: 'follow', active: true,
        playbook: 'stage-' + request, skillLoaded: true,
      });
    },
  });
  mountStatusView(harness, 'sess-1');
  await flush();
  assert.equal(harness.fetchCalls.length, 1);
  // 快照缺少 change 字段时按相关变化处理
  events.emit();
  await flush();
  assert.equal(harness.fetchCalls.length, 2);
  assert.equal(statusEntriesOf(harness.fakeReact.getTree())['当前阶段（playbook）'], 'stage-2');
  // getSnapshot 抛错时也按相关变化处理，且不向调用方抛出
  events.setSnapshotError(new Error('snapshot failed'));
  assert.doesNotThrow(() => events.emit());
  await flush();
  assert.equal(harness.fetchCalls.length, 3);
  assert.equal(statusEntriesOf(harness.fakeReact.getTree())['当前阶段（playbook）'], 'stage-3');
  assert.equal(events.state.snapshotCalls, 2);
  // 快照恢复后继续按 change 判断
  events.setSnapshotError(null);
  events.emit({ kind: 'append', entries: [{ type: 'transient' }] });
  await flush();
  assert.equal(harness.fetchCalls.length, 3);
  assert.equal(events.state.snapshotCalls, 3);
  assert.equal(harness.timerCalls.length, 0);
});

test('StatusView 相同状态响应不增加渲染次数，状态变化时重新渲染', async () => {
  const events = createFakeEventSource();
  let playbook = 'implement';
  const harness = createHarness({
    sessionBinding: () => ({ eventSource: events.eventSource }),
    fetchImpl: async () => sessionStatusResponse({
      sessionId: 'sess-1', workflowEnabled: true, gateMode: 'follow', active: true,
      playbook, skillLoaded: true,
    }),
  });
  mountStatusView(harness, 'sess-1');
  await flush();
  assert.equal(harness.fetchCalls.length, 1);
  const rendersAfterFirstLoad = harness.fakeReact.getRenderCount();
  const sameChange = { kind: 'append', entries: [{ type: 'event' }] };
  // 返回与当前展示相同的规范化状态：不增加渲染次数
  events.emit(sameChange);
  await flush();
  assert.equal(harness.fetchCalls.length, 2);
  assert.equal(harness.fakeReact.getRenderCount(), rendersAfterFirstLoad);
  assert.equal(statusEntriesOf(harness.fakeReact.getTree())['当前阶段（playbook）'], 'implement');
  // 状态变化时更新并重新渲染
  playbook = 'review';
  events.emit(sameChange);
  await flush();
  assert.equal(harness.fetchCalls.length, 3);
  assert.ok(harness.fakeReact.getRenderCount() > rendersAfterFirstLoad);
  assert.equal(statusEntriesOf(harness.fakeReact.getTree())['当前阶段（playbook）'], 'review');
  assert.equal(harness.timerCalls.length, 0);
});

test('StatusView 取消订阅抛错时卸载不抛错且监听已移除', async () => {
  const events = createFakeEventSource();
  events.setUnsubscribeThrows(true);
  const harness = createHarness({
    sessionBinding: () => ({ eventSource: events.eventSource }),
    fetchImpl: async () => sessionStatusResponse({ sessionId: 'sess-1' }),
  });
  mountStatusView(harness, 'sess-1');
  await flush();
  assert.equal(events.state.subscribeCalls, 1);
  assert.doesNotThrow(() => harness.fakeReact.unmount());
  assert.equal(harness.fakeReact.getCleanupRuns(), 1);
  assert.equal(events.state.unsubscribeCalls, 1);
  assert.equal(events.state.listeners.length, 0);
  assert.equal(harness.fakeReact.getTree(), null);
});

test('StatusView 在英文 locale 下读取失败展示英文错误文案与重试按钮', async () => {
  const harness = createHarness({
    dictionary: 'en',
    fetchImpl: async () => jsonResponse(500, { ok: false, error: 'service unavailable' }),
  });
  mountStatusView(harness, 'sess-1');
  await flush();
  const tree = harness.fakeReact.getTree();
  assert.equal(textOf(findOne(tree, (node) => node.props.role === 'status')), 'Failed to load session status: service unavailable');
  const retry = findOne(tree, (node) => node.type === 'button');
  assert.ok(retry);
  assert.equal(textOf(retry), 'Retry');
});

test('StatusView 在请求进行中收到多次事件只合并为一次补读', async () => {
  const events = createFakeEventSource();
  const first = deferred();
  const second = deferred();
  let calls = 0;
  const harness = createHarness({
    sessionBinding: () => ({ eventSource: events.eventSource }),
    fetchImpl: async () => {
      calls += 1;
      return calls === 1 ? first.promise : second.promise;
    },
  });
  mountStatusView(harness, 'sess-1');
  assert.equal(harness.fetchCalls.length, 1);
  events.emit();
  events.emit();
  assert.equal(harness.fetchCalls.length, 1);
  first.resolve(sessionStatusResponse({
    sessionId: 'sess-1', workflowEnabled: true, gateMode: 'follow', active: true, playbook: 'implement', skillLoaded: true,
  }));
  await flush();
  assert.equal(harness.fetchCalls.length, 2);
  let entries = statusEntriesOf(harness.fakeReact.getTree());
  assert.equal(entries['当前阶段（playbook）'], 'implement');
  second.resolve(sessionStatusResponse({
    sessionId: 'sess-1', workflowEnabled: true, gateMode: 'off', active: false, playbook: 'review', skillLoaded: false,
  }));
  await flush();
  assert.equal(harness.fetchCalls.length, 2);
  entries = statusEntriesOf(harness.fakeReact.getTree());
  assert.equal(entries['门禁模式'], '始终关闭');
  assert.equal(entries['当前阶段（playbook）'], 'review');
  assert.equal(harness.timerCalls.length, 0);
});

test('StatusView 切换会话时取消旧订阅并忽略旧会话迟到响应', async () => {
  const oldDeferred = deferred();
  const oldEvents = createFakeEventSource();
  const newEvents = createFakeEventSource();
  const harness = createHarness({
    sessionBinding: (sessionId) => ({
      eventSource: sessionId === 'sess-old' ? oldEvents.eventSource : newEvents.eventSource,
    }),
    fetchImpl: async (url) => {
      if (url.includes('sess-old')) return oldDeferred.promise;
      return sessionStatusResponse({
        sessionId: 'sess-new', workflowEnabled: true, gateMode: 'on', active: true, playbook: 'new-stage', skillLoaded: true,
      });
    },
  });
  const component = statusComponentOf(harness);
  harness.fakeReact.mount(component, { sessionId: 'sess-old' });
  assert.equal(harness.fetchCalls.length, 1);
  assert.equal(harness.fetchCalls[0].url, '/api/pstack-workflow/session?id=sess-old');
  assert.equal(oldEvents.state.subscribeCalls, 1);
  assert.deepEqual(harness.calls.sessionBindingCalls, ['sess-old']);
  // 切换会话：卸载旧 effect、订阅新会话并加载新数据
  harness.fakeReact.updateProps({ sessionId: 'sess-new' });
  assert.equal(oldEvents.state.unsubscribeCalls, 1);
  assert.equal(oldEvents.state.listeners.length, 0);
  assert.equal(newEvents.state.subscribeCalls, 1);
  assert.deepEqual(harness.calls.sessionBindingCalls, ['sess-old', 'sess-new']);
  await flush();
  assert.equal(harness.fetchCalls.length, 2);
  assert.equal(harness.fetchCalls[1].url, '/api/pstack-workflow/session?id=sess-new');
  let entries = statusEntriesOf(harness.fakeReact.getTree());
  assert.equal(entries['工作流激活'], '已激活');
  assert.equal(entries['当前阶段（playbook）'], 'new-stage');
  // 旧会话的迟到响应不得覆盖新会话结果
  oldDeferred.resolve(sessionStatusResponse({
    sessionId: 'sess-old', workflowEnabled: false, gateMode: 'off', active: false, playbook: 'old-stage', skillLoaded: false,
  }));
  await flush();
  entries = statusEntriesOf(harness.fakeReact.getTree());
  assert.equal(entries['工作流激活'], '已激活');
  assert.equal(entries['门禁模式'], '始终开启');
  assert.equal(entries['当前阶段（playbook）'], 'new-stage');
  assert.equal(harness.fetchCalls.length, 2);
  // 旧事件源已无监听，触发不产生新请求
  oldEvents.emit();
  await flush();
  assert.equal(harness.fetchCalls.length, 2);
  harness.fakeReact.unmount();
  assert.equal(newEvents.state.unsubscribeCalls, 1);
});

test('StatusView 卸载时取消订阅并忽略迟到响应', async () => {
  const events = createFakeEventSource();
  const pending = deferred();
  const harness = createHarness({
    sessionBinding: () => ({ eventSource: events.eventSource }),
    fetchImpl: async () => pending.promise,
  });
  mountStatusView(harness, 'sess-1');
  const rendersBeforeUnmount = harness.fakeReact.getRenderCount();
  assert.equal(harness.fetchCalls.length, 1);
  assert.equal(events.state.subscribeCalls, 1);
  harness.fakeReact.unmount();
  assert.equal(harness.fakeReact.getCleanupRuns(), 1);
  assert.equal(events.state.unsubscribeCalls, 1);
  assert.equal(events.state.listeners.length, 0);
  pending.resolve(sessionStatusResponse({
    sessionId: 'sess-1', workflowEnabled: true, gateMode: 'on', active: true, playbook: 'late', skillLoaded: true,
  }));
  await flush();
  assert.equal(harness.fakeReact.getTree(), null);
  assert.equal(harness.fakeReact.getRenderCount(), rendersBeforeUnmount);
  assert.doesNotThrow(() => harness.fakeReact.unmount());
});

test('StatusView 在 sessions、binding 或 eventSource 不可用时降级为首次读取且不抛错', async () => {
  const cases = [
    { name: '无 sessions 服务', omitSessions: true },
    { name: '无 binding 方法', replaceSessions: {} },
    { name: 'binding 返回 undefined', sessionBinding: () => undefined },
    { name: 'binding 返回无 eventSource', sessionBinding: () => ({}) },
    { name: 'eventSource 无 subscribe', sessionBinding: () => ({ eventSource: {} }) },
    { name: 'subscribe 抛错', sessionBinding: () => ({ eventSource: { subscribe() { throw new Error('subscribe failed'); } } }) },
    { name: 'binding 抛错', sessionBinding: () => { throw new Error('binding failed'); } },
  ];
  for (const item of cases) {
    const harness = createHarness({
      sessionBinding: item.sessionBinding,
      fetchImpl: async () => sessionStatusResponse({
        sessionId: 'sess-1', workflowEnabled: true, gateMode: 'follow', active: true, playbook: 'implement', skillLoaded: true,
      }),
    });
    if (item.omitSessions) delete harness.ctx.sessions;
    else if (item.replaceSessions) harness.ctx.sessions = item.replaceSessions;
    assert.doesNotThrow(() => mountStatusView(harness, 'sess-1'), item.name);
    await flush();
    assert.equal(harness.fetchCalls.length, 1, item.name);
    assert.equal(harness.fetchCalls[0].url, '/api/pstack-workflow/session?id=sess-1', item.name);
    const entries = statusEntriesOf(harness.fakeReact.getTree());
    assert.equal(entries['工作流激活'], '已激活', item.name);
    assert.equal(entries['当前阶段（playbook）'], 'implement', item.name);
    assert.equal(harness.timerCalls.length, 0, item.name);
    harness.fakeReact.unmount();
  }
});

test('StatusView 在英文 locale 下展示英文文案', async () => {
  const harness = createHarness({
    dictionary: 'en',
    fetchImpl: async () => sessionStatusResponse({ sessionId: 'sess-1' }),
  });
  mountStatusView(harness, 'sess-1');
  await flush();
  const tree = harness.fakeReact.getTree();
  assert.equal(findOne(tree, (node) => node.type === 'section').props['aria-label'], 'pstack workflow status');
  const entries = statusEntriesOf(tree);
  assert.equal(entries['Workflow active'], 'Inactive');
  assert.equal(entries['Session workflow'], 'Off');
  assert.equal(entries['Gate mode'], 'Unknown');
  assert.equal(entries['Gate effective'], 'Not effective');
  assert.equal(entries['poteto-mode skill'], 'Not loaded');
  assert.equal(entries['Current stage (playbook)'], 'Not declared');
});
