import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLAYBOOKS } from '../lib/playbooks.js';
import { PINNED_CURSOR_TEAM_KIT, PINNED_UPSTREAM, UPSTREAM_VERSION_URL } from '../lib/upstream.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(rel) {
  return readFileSync(path.join(ROOT, rel), 'utf8');
}

function listFilesRecursive(dir, prefix = '') {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) files.push(...listFilesRecursive(path.join(dir, entry.name), rel));
    else files.push(rel);
  }
  return files.sort();
}

const LIB_FILES = readdirSync(path.join(ROOT, 'lib'))
  .filter((name) => name.endsWith('.js'))
  .sort()
  .map((name) => `lib/${name}`);
const HOST_FILES = ['index.js', 'client.js', ...LIB_FILES];

const PRINCIPLE_NAMES = [
  'attack-the-premise',
  'boundary-discipline',
  'build-the-lever',
  'encode-lessons-in-structure',
  'exhaust-the-design-space',
  'experience-first',
  'explain-the-number',
  'fix-root-causes',
  'foundational-thinking',
  'guard-the-context-window',
  'laziness-protocol',
  'make-operations-idempotent',
  'migrate-callers-then-delete-legacy-apis',
  'minimize-reader-load',
  'model-the-domain',
  'never-block-on-the-human',
  'outcome-oriented-execution',
  'prove-it-works',
  'redesign-from-first-principles',
  'separate-before-serializing-shared-state',
  'sequence-verifiable-units',
  'subtract-before-you-add',
  'test-behavior-not-implementation',
  'type-system-discipline',
];

// dsh-pstack-prive 额外提供、既不属于 pstack 原生技能集也不在随包 cursor-team-kit 3 个技能内的技能，不应随包。
const LEGACY_EXTRA_SKILLS = [
  'agent-browser', 'babysit', 'docs-drift',
  'domain-modeling', 'fix-ci', 'fix-merge-conflicts', 'get-pr-comments',
  'make-pr-easy-to-review', 'pre-release-review', 'setup-project-docs',
  'thermo-nuclear-code-quality-review', 'thermo-nuclear-review', 'thermos',
  'what-did-i-get-done', 'writing-for-agents', 'signal',
];

test('宿主与客户端代码不含 systemPrompt、检查点标识与旧插件名称', () => {
  const forbidden = [
    { label: 'systemPrompt', pattern: /systemPrompt/ },
    { label: 'checkpoint', pattern: /checkpoint/i },
    { label: 'contextPercent', pattern: /contextPercent/ },
    { label: 'triggerTurns', pattern: /triggerTurns/ },
    { label: 'repeatTurns', pattern: /repeatTurns/ },
    { label: 'dsh-pstack-prive', pattern: /dsh-pstack-prive/ },
    { label: 'pstackHome', pattern: /pstackHome/ },
    { label: 'pstackPotetoMode', pattern: /pstackPotetoMode/ },
    { label: 'pstackVersionCheck', pattern: /pstackVersionCheck/ },
  ];
  for (const rel of HOST_FILES) {
    const text = read(rel);
    for (const { label, pattern } of forbidden) {
      assert.equal(pattern.test(text), false, `${rel} 不应包含 ${label}`);
    }
  }
});

test('index.js 只装配工具、守卫、注入器与路由，不注册系统提示、槽或命令', () => {
  const text = read('index.js');
  assert.equal(/systemPrompt/.test(text), false);
  assert.equal(/ctx\.slots\b/.test(text), false);
  assert.equal(/ctx\.commands\b/.test(text), false);
  assert.equal(/ctx\.systemPrompt\b/.test(text), false);
  // 装配预期：工具注册、守卫、pre-step 与 webServer 路由
  assert.ok(text.includes('ctx.tools.register('));
  assert.ok(text.includes('ctx.tools.guard('));
  assert.ok(text.includes("ctx.on('agent/pre-step'"));
  assert.ok(text.includes('ctx.webServer.register('));
  assert.ok(text.includes('openSessionStore(ctx.storageDomain)'));
});

test('client.js 是 classic __ModuleLoader__ 模块且仅注册 settings.section 与 conversation.view 槽', () => {
  const text = read('client.js');
  assert.equal(/^\s*(?:import|export)\s/m.test(text), false, 'client.js 不应包含 ESM import/export');
  assert.equal((text.match(/__ModuleLoader__\.load\(/g) ?? []).length, 1);
  assert.ok(text.includes('(window)).__ModuleLoader__.load({'));
  assert.equal(/\bdocument\s*\./.test(text), false, 'client.js 不应操作 document');
  const injections = [...text.matchAll(/ctx\.slots\.inject\(\s*['"]([^'"]+)['"]/g)].map((match) => match[1]);
  assert.deepEqual(injections, ['settings.section', 'conversation.view']);
  assert.equal((text.match(/ctx\.slots\.inject\(/g) ?? []).length, 2);
  assert.equal((text.match(/ctx\.slots\.register\(/g) ?? []).length, 2);
  const slotNames = [...text.matchAll(/name:\s*['"]([^'"]+)['"]/g)].map((match) => match[1]);
  assert.deepEqual(slotNames, ['settings.section', 'conversation.view']);
  const registerWindows = [...text.matchAll(/ctx\.slots\.register\(/g)].map((match) => text.slice(match.index, match.index + 400));
  const settingsWindow = registerWindows[0];
  assert.ok(settingsWindow.includes("name: 'settings.section'"));
  assert.ok(settingsWindow.includes("id: 'pstack-workflow'"));
  assert.ok(settingsWindow.includes('order: 30'));
  assert.ok(settingsWindow.includes('locale: NS'));
  const viewWindow = registerWindows[1];
  assert.ok(viewWindow.includes("name: 'conversation.view'"));
  assert.ok(viewWindow.includes("id: 'pstack-status'"));
  assert.ok(viewWindow.includes('order: 50'));
  assert.ok(viewWindow.includes('locale: NS'));
  assert.ok(viewWindow.includes("label: function () { return t('statusTab'); }"));
  // 客户端注入服务包含 slots、locale 与 sessions
  assert.ok(text.includes("inject: ['slots', 'locale', 'sessions']"));
  assert.ok(text.includes('ctx.sessions'));
  // 不轮询：不使用 setInterval/setTimeout
  assert.equal(/\bsetInterval\b/.test(text), false, 'client.js 不应使用 setInterval');
  assert.equal(/\bsetTimeout\b/.test(text), false, 'client.js 不应使用 setTimeout');
  // 其余客户端 API 仅限 locale 寄存器与数据 fetch
  assert.ok(text.includes('ctx.locale.register(NS'));
  assert.ok(text.includes('fetch(SETTINGS_PATH'));
  assert.ok(text.includes('fetch(SESSION_PATH'));
});

test('lib/upstream.js 与 upstream/lock.json 及版本检查地址一致', () => {
  const lock = JSON.parse(read('upstream/lock.json'));
  assert.equal(PINNED_UPSTREAM.version, lock.pstackVersion);
  assert.equal(PINNED_UPSTREAM.commit, lock.commit);
  assert.equal(PINNED_UPSTREAM.source, lock.source);
  assert.equal(PINNED_UPSTREAM.version, '0.15.51');
  assert.equal(PINNED_UPSTREAM.commit, 'aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb');
  assert.equal(PINNED_UPSTREAM.source, 'https://github.com/backnotprop/pstack');
  assert.ok(Object.isFrozen(PINNED_UPSTREAM));
  assert.equal(UPSTREAM_VERSION_URL, 'https://raw.githubusercontent.com/backnotprop/pstack/main/plugin.json');
});

test('lib/upstream.js 与 upstream/cursor-team-kit/lock.json 一致并钉定 3 个技能', () => {
  const lock = JSON.parse(read('upstream/cursor-team-kit/lock.json'));
  assert.equal(PINNED_CURSOR_TEAM_KIT.source, 'https://github.com/cursor/plugins');
  assert.equal(PINNED_CURSOR_TEAM_KIT.commit, 'ca782ed8b3c2c521cead8e1720d55c3a5dbf2347');
  assert.equal(PINNED_CURSOR_TEAM_KIT.path, 'cursor-team-kit');
  assert.deepEqual([...PINNED_CURSOR_TEAM_KIT.skills], ['control-cli', 'control-ui', 'deslop']);
  assert.ok(Object.isFrozen(PINNED_CURSOR_TEAM_KIT));
  assert.equal(lock.source, PINNED_CURSOR_TEAM_KIT.source);
  assert.equal(lock.commit, PINNED_CURSOR_TEAM_KIT.commit);
  assert.equal(lock.path, PINNED_CURSOR_TEAM_KIT.path);
  assert.deepEqual([...lock.skills].sort(), [...PINNED_CURSOR_TEAM_KIT.skills].sort());
});

test('lib/playbooks.js 恰好 22 个且与 dist playbook 文件名一致', () => {
  assert.equal(PLAYBOOKS.length, 22);
  assert.equal(new Set(PLAYBOOKS).size, 22);
  assert.ok(Object.isFrozen(PLAYBOOKS));
  const playbookDir = path.join(ROOT, 'dist', 'pstack', 'skills', 'poteto-mode', 'playbooks');
  assert.ok(existsSync(playbookDir), '缺少 dist/pstack/skills/poteto-mode/playbooks');
  const files = readdirSync(playbookDir)
    .filter((name) => name.endsWith('.md'))
    .map((name) => name.slice(0, -3))
    .sort();
  assert.equal(files.length, 22);
  assert.deepEqual(files, [...PLAYBOOKS].sort());
});

test('overrides/pstack 文件清单恰好为 27 个适配文件', () => {
  const overridesRoot = path.join(ROOT, 'overrides', 'pstack');
  assert.ok(existsSync(overridesRoot), '缺少 overrides/pstack');
  const actual = listFilesRecursive(overridesRoot);
  const expected = [
    'docs/harness/dsh.md',
    'skills/architect/SKILL.md',
    'skills/arena/SKILL.md',
    'skills/automate-me/SKILL.md',
    'skills/create-formal-verification-skill/SKILL.md',
    'skills/create-verification-skill/SKILL.md',
    'skills/figure-it-out/SKILL.md',
    'skills/how/SKILL.md',
    'skills/interrogate/SKILL.md',
    'skills/maintain-formal-verification-skill/SKILL.md',
    'skills/maintain-verification-skill/SKILL.md',
    'skills/make-bot-ui/SKILL.md',
    'skills/no-comments/SKILL.md',
    'skills/no-prose/SKILL.md',
    'skills/poteto-help/SKILL.md',
    'skills/poteto-mode/SKILL.md',
    'skills/poteto-mode/scripts/watch-pr/github.test.ts',
    'skills/poteto-mode/scripts/watch-pr/github.ts',
    'skills/poteto-mode/scripts/worktree-audit.sh',
    'skills/principle-type-system-discipline/SKILL.md',
    'skills/recall/SKILL.md',
    'skills/reflect/SKILL.md',
    'skills/setup-pstack/SKILL.md',
    'skills/show-me-your-work/SKILL.md',
    'skills/swarm/SKILL.md',
    'skills/teach/SKILL.md',
    'skills/technical-writing/SKILL.md',
  ];
  assert.deepEqual(actual, expected);
});

test('所有覆盖的 SKILL.md 都指向 DSH 适配文档', () => {
  const files = listFilesRecursive(path.join(ROOT, 'overrides', 'pstack', 'skills')).filter((file) => file.endsWith('/SKILL.md'));
  assert.equal(files.length, 23);
  for (const rel of files) {
    const text = readFileSync(path.join(ROOT, 'overrides', 'pstack', 'skills', rel), 'utf8');
    assert.ok(text.includes('<pstack>/docs/harness/dsh.md'), `${rel} 未指向 DSH 适配文档`);
  }
});

test('poteto-help 与 setup-pstack 已完成 DSH 适配', () => {
  const help = read('overrides/pstack/skills/poteto-help/SKILL.md');
  assert.equal(help.includes('../../docs/guide'), false);
  assert.equal(help.includes('agents/poteto-agent.md'), false);
  assert.ok(help.includes('pstack 工作流'));
  const setup = read('overrides/pstack/skills/setup-pstack/SKILL.md');
  assert.equal(setup.includes('.cursor/'), false);
  assert.equal(setup.includes('pstack-models.mdc'), false);
  assert.ok(setup.includes('no role models or budgets to configure'));
});

test('dist/pstack/skills 包含 60 个 pstack 原生技能与 3 个 Cursor Team Kit 技能，且不含其他旧插件技能', () => {
  const skillsRoot = path.join(ROOT, 'dist', 'pstack', 'skills');
  const upstreamRoot = path.join(ROOT, 'upstream', 'pstack', 'skills');
  const vendoredRoot = path.join(ROOT, 'upstream', 'cursor-team-kit', 'skills');
  assert.ok(existsSync(skillsRoot), '缺少 dist/pstack/skills（需先执行 pnpm run build）');
  const actual = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const listDirs = (dir) =>
    readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  const native = listDirs(upstreamRoot);
  const vendored = listDirs(vendoredRoot);
  const expected = [...native, ...vendored].sort();
  assert.equal(native.length, 60);
  assert.deepEqual(vendored, ['control-cli', 'control-ui', 'deslop']);
  assert.equal(actual.length, 63);
  assert.deepEqual(actual, expected);
  assert.ok(actual.includes('poteto-mode'));
  for (const name of PRINCIPLE_NAMES) {
    assert.ok(actual.includes(`principle-${name}`), `缺少原则技能 principle-${name}`);
  }
  for (const name of actual) {
    assert.ok(existsSync(path.join(skillsRoot, name, 'SKILL.md')), `${name} 缺少 SKILL.md`);
  }
  for (const name of vendored) {
    assert.equal(
      readFileSync(path.join(skillsRoot, name, 'SKILL.md'), 'utf8'),
      readFileSync(path.join(vendoredRoot, name, 'SKILL.md'), 'utf8'),
      `${name} 应与 cursor-team-kit 快照一致`,
    );
  }
  for (const name of LEGACY_EXTRA_SKILLS) {
    assert.equal(actual.includes(name), false, `不应包含旧插件额外技能 ${name}`);
  }
  assert.ok(existsSync(path.join(skillsRoot, 'poteto-mode', 'worker.md')));
  assert.ok(existsSync(path.join(ROOT, 'dist', 'pstack', 'docs', 'harness', 'dsh.md')));
  assert.ok(existsSync(path.join(ROOT, 'dist', 'pstack', 'cursor-team-kit', 'LICENSE')));
  assert.ok(existsSync(path.join(ROOT, 'dist', 'pstack', 'cursor-team-kit', 'lock.json')));
  assert.equal(existsSync(path.join(ROOT, 'dist', 'pstack', 'agents')), false);
  assert.equal(existsSync(path.join(ROOT, 'dist', 'pstack', 'docs', 'guide')), false);
});

test('运行时零依赖：lib 与 index.js 仅导入 node: 内置模块与相对路径', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0, '不应声明运行期 dependencies');
  for (const rel of ['index.js', ...LIB_FILES]) {
    const text = read(rel);
    const specifiers = [
      ...[...text.matchAll(/^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)].map((match) => match[1]),
      ...[...text.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1]),
    ];
    for (const specifier of specifiers) {
      assert.ok(
        specifier.startsWith('node:') || specifier.startsWith('./') || specifier.startsWith('../'),
        `${rel} 导入了非 node:/相对路径模块：${specifier}`,
      );
    }
    assert.equal(/\brequire\s*\(/.test(text), false, `${rel} 不应使用 require`);
  }
});

test('client.js 仅 require react，无其他客户端依赖', () => {
  const text = read('client.js');
  const codeText = text
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      return !trimmed.startsWith('//') && !trimmed.startsWith('*') && !trimmed.startsWith('/*');
    })
    .join('\n');
  const required = [...codeText.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1]);
  assert.deepEqual(required, ['react']);
  assert.equal(/^\s*import\s/m.test(text), false);
});
