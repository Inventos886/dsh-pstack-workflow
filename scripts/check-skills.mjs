#!/usr/bin/env node
// Verify the generated skill tree at dist/pstack: deterministic regeneration,
// bundled skill manifest, frontmatter, playbooks, DSH adaptations, and relative refs.

import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PINNED_CURSOR_TEAM_KIT, PINNED_UPSTREAM } from '../lib/upstream.js';
import { PLAYBOOKS } from '../lib/playbooks.js';
import {
  CURSOR_TEAM_KIT_ROOT,
  DIST_PSTACK,
  OVERRIDES_ROOT,
  POTETO_SKILL_NAME,
  PRINCIPLE_SKILL_PREFIX,
  SNAPSHOT_ROOT,
  generateSkills,
  listSkills,
  verifyPinnedCursorTeamKit,
  verifyPinnedUpstream,
} from './generate-skills.mjs';

const SKILLS_DIR = path.join(DIST_PSTACK, 'skills');
const POTETO_DIR = path.join(SKILLS_DIR, POTETO_SKILL_NAME);
const ADAPTER_PATH = path.join(DIST_PSTACK, 'docs', 'harness', 'dsh.md');
const EXPECTED_PSTACK_SKILL_COUNT = 60;
const VENDORED_SKILLS = [...PINNED_CURSOR_TEAM_KIT.skills].sort();
const EXPECTED_SKILL_COUNT = EXPECTED_PSTACK_SKILL_COUNT + VENDORED_SKILLS.length;
const EXPECTED_PRINCIPLE_COUNT = 24;
const EXPECTED_PLAYBOOK_COUNT = 22;

// Non-pstack skills referenced by the bundled text but not shipped here.
// Missing targets in this set are reported as known limitations, not failures.
const OUT_OF_SCOPE_SKILLS = new Set(['signal']);

// Files that overrides/pstack is allowed to provide (design 4.2).
const EXPECTED_OVERRIDES = new Set([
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
]);

// Relative references in Markdown: [pattern, kind, resolved against].
const REFERENCE_PATTERNS = [
  { kind: 'file', relativeTo: 'file', regex: /(?:^|[^A-Za-z0-9_./-])(\.\.\/(?:playbooks|references|scripts)\/[A-Za-z0-9._/-]+)/g },
  { kind: 'file', relativeTo: 'skill', regex: /(?:^|[^A-Za-z0-9_./-])((?:playbooks|references)\/[A-Za-z0-9._-]+\.md)/g },
  { kind: 'file', relativeTo: 'skill', regex: /(?:^|[^A-Za-z0-9_./-])(scripts\/[A-Za-z0-9._/-]+)/g },
  { kind: 'skill', relativeTo: 'file', regex: /(\.\.\/[A-Za-z0-9._-]+\/SKILL\.md)/g },
  { kind: 'skill', relativeTo: 'skills', regex: /(?:^|[^A-Za-z0-9_./-])([A-Za-z0-9][A-Za-z0-9._-]*\/SKILL\.md)/g },
];

/** @type {string[]} */
const errors = [];
/** @type {Map<string, { ref: string, file: string }>} */
const knownOutOfScope = new Map();

/** @param {unknown} error */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/** @param {string} message */
function fail(message) {
  errors.push(message);
}

/** Sorted relative file paths under root using POSIX separators. @param {string} root @returns {Promise<string[]>} */
async function listFiles(root) {
  /** @type {string[]} */
  const files = [];
  /** @param {string} directory */
  async function visit(directory) {
    const entries = (await readdir(directory, { withFileTypes: true })).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolute);
      } else if (entry.isFile()) {
        files.push(path.relative(root, absolute).split(path.sep).join('/'));
      } else {
        fail(`unsupported non-file entry in generated tree: ${absolute}`);
      }
    }
  }
  await visit(root);
  return files.sort();
}

/** Compare the freshly generated tree with dist/pstack byte for byte. */
async function compareWithDist(freshRoot) {
  if (!existsSync(DIST_PSTACK)) {
    fail('missing dist/pstack; run node scripts/generate-skills.mjs');
    return;
  }
  const expected = await listFiles(freshRoot);
  const actual = await listFiles(DIST_PSTACK);
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);
  for (const file of expected) {
    if (!actualSet.has(file)) fail(`dist/pstack is missing generated file: ${file}`);
  }
  for (const file of actual) {
    if (!expectedSet.has(file)) fail(`dist/pstack has unexpected file: ${file}`);
  }
  for (const file of expected) {
    if (!actualSet.has(file)) continue;
    const [expectedBytes, actualBytes] = await Promise.all([
      readFile(path.join(freshRoot, file)),
      readFile(path.join(DIST_PSTACK, file)),
    ]);
    if (!expectedBytes.equals(actualBytes)) {
      fail(`dist/pstack differs from a fresh build: ${file}`);
    }
  }
}

/** @param {string} value */
function stripYamlScalar(value) {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1);
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** @param {string} text @param {string} label */
function parseFrontmatter(text, label) {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') {
    fail(`${label}: missing opening --- frontmatter fence`);
    return null;
  }
  const end = lines.indexOf('---', 1);
  if (end === -1) {
    fail(`${label}: missing closing --- frontmatter fence`);
    return null;
  }
  /** @type {Record<string, string>} */
  const fields = {};
  for (const line of lines.slice(1, end)) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (match !== null) fields[match[1]] = match[2];
  }
  return fields;
}

/** @param {string} file @param {string} label */
async function requireFile(file, label) {
  if (!existsSync(file)) {
    fail(`missing ${label}: ${path.relative(DIST_PSTACK, file)}`);
    return false;
  }
  const info = await stat(file);
  if (!info.isFile()) {
    fail(`${label} is not a file: ${path.relative(DIST_PSTACK, file)}`);
    return false;
  }
  return true;
}

async function checkSkillTree() {
  if (!existsSync(SKILLS_DIR)) {
    fail('missing dist/pstack/skills');
    return;
  }
  const entries = await readdir(SKILLS_DIR, { withFileTypes: true });
  const dirs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const stray = entries.filter((entry) => !entry.isDirectory()).map((entry) => entry.name);
  if (stray.length > 0) fail(`unexpected non-directory entries in dist/pstack/skills: ${stray.join(', ')}`);
  const upstreamSkills = path.join(SNAPSHOT_ROOT, 'skills');
  const vendoredSkills = path.join(CURSOR_TEAM_KIT_ROOT, 'skills');
  const vendoredNames = existsSync(vendoredSkills) ? await listSkills(vendoredSkills) : [];
  if (JSON.stringify(vendoredNames) !== JSON.stringify(VENDORED_SKILLS)) {
    fail(`upstream/cursor-team-kit/skills must contain exactly ${VENDORED_SKILLS.join(', ')}, found: ${vendoredNames.join(', ') || '(none)'}`);
  }
  const upstreamNames = existsSync(upstreamSkills) ? await listSkills(upstreamSkills) : [];
  if (upstreamNames.length !== EXPECTED_PSTACK_SKILL_COUNT) {
    fail(`expected ${EXPECTED_PSTACK_SKILL_COUNT} pstack snapshot skills, found ${upstreamNames.length}`);
  }
  const expectedNames = [...upstreamNames, ...vendoredNames].sort();
  if (dirs.length !== EXPECTED_SKILL_COUNT) {
    fail(`expected ${EXPECTED_SKILL_COUNT} skill directories, found ${dirs.length}: ${dirs.join(', ')}`);
  }
  if (!dirs.includes(POTETO_SKILL_NAME)) fail(`missing ${POTETO_SKILL_NAME} skill directory`);
  const principles = dirs.filter((name) => name.startsWith(PRINCIPLE_SKILL_PREFIX));
  if (principles.length !== EXPECTED_PRINCIPLE_COUNT) {
    fail(`expected ${EXPECTED_PRINCIPLE_COUNT} principle-* skill directories, found ${principles.length}`);
  }
  if (expectedNames.length > 0 && JSON.stringify(dirs) !== JSON.stringify(expectedNames)) {
    const missing = expectedNames.filter((name) => !dirs.includes(name));
    const extra = dirs.filter((name) => !expectedNames.includes(name));
    if (missing.length > 0) fail(`dist/pstack/skills misses snapshot skills: ${missing.join(', ')}`);
    if (extra.length > 0) fail(`dist/pstack/skills has extra skills: ${extra.join(', ')}`);
  }
  for (const name of dirs) {
    const skillFile = path.join(SKILLS_DIR, name, 'SKILL.md');
    if (!(await requireFile(skillFile, `${name} skill`))) continue;
    const text = await readFile(skillFile, 'utf8');
    const fields = parseFrontmatter(text, `skills/${name}/SKILL.md`);
    if (fields === null) continue;
    const declaredName = fields.name === undefined ? '' : stripYamlScalar(fields.name);
    const description = fields.description === undefined ? '' : stripYamlScalar(fields.description);
    if (declaredName !== name) {
      fail(`skills/${name}/SKILL.md: frontmatter name ${JSON.stringify(declaredName)} does not match directory name`);
    }
    if (description === '') fail(`skills/${name}/SKILL.md: missing frontmatter description`);
  }
}

async function checkPotetoContents() {
  await requireFile(path.join(POTETO_DIR, 'worker.md'), 'poteto-mode worker');
  await requireFile(path.join(POTETO_DIR, 'references', 'bugbot-triage.md'), 'bugbot triage reference');
  await requireFile(path.join(POTETO_DIR, 'scripts', 'worktree-audit.sh'), 'worktree audit script');
  await requireFile(path.join(POTETO_DIR, 'scripts', 'watch-pr', 'github.ts'), 'watch-pr GitHub adapter');
  if (!Number.isInteger(PLAYBOOKS.length) || PLAYBOOKS.length !== EXPECTED_PLAYBOOK_COUNT) {
    fail(`lib/playbooks.js must export ${EXPECTED_PLAYBOOK_COUNT} playbooks, found ${PLAYBOOKS.length}`);
  }
  if (new Set(PLAYBOOKS).size !== PLAYBOOKS.length) fail('lib/playbooks.js contains duplicate playbook names');
  const playbooksDir = path.join(POTETO_DIR, 'playbooks');
  if (!existsSync(playbooksDir)) {
    fail('missing poteto-mode playbooks directory');
  } else {
    const entries = await readdir(playbooksDir, { withFileTypes: true });
    const markdown = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.md')).map((entry) => entry.name.slice(0, -3)).sort();
    const expected = [...PLAYBOOKS].sort();
    if (markdown.length !== EXPECTED_PLAYBOOK_COUNT) {
      fail(`expected ${EXPECTED_PLAYBOOK_COUNT} playbook files, found ${markdown.length}`);
    }
    const missing = expected.filter((name) => !markdown.includes(name));
    const extra = markdown.filter((name) => !expected.includes(name));
    if (missing.length > 0) fail(`missing playbook files for PLAYBOOKS entries: ${missing.join(', ')}`);
    if (extra.length > 0) fail(`playbook files not listed in PLAYBOOKS: ${extra.join(', ')}`);
  }
}

async function checkAdaptations() {
  const potetoSkill = path.join(POTETO_DIR, 'SKILL.md');
  if (await requireFile(potetoSkill, 'poteto-mode SKILL.md')) {
    const text = await readFile(potetoSkill, 'utf8');
    if (!text.includes('<pstack>/docs/harness/dsh.md')) fail('poteto-mode/SKILL.md does not point at <pstack>/docs/harness/dsh.md');
    if (!/^disable-model-invocation:\s*true$/m.test(text)) fail('poteto-mode/SKILL.md lost disable-model-invocation: true frontmatter');
  }
  const typeSkill = path.join(SKILLS_DIR, 'principle-type-system-discipline', 'SKILL.md');
  if (await requireFile(typeSkill, 'principle-type-system-discipline SKILL.md')) {
    const text = await readFile(typeSkill, 'utf8');
    if (!text.includes('<pstack>/docs/harness/dsh.md')) fail('principle-type-system-discipline/SKILL.md does not point at <pstack>/docs/harness/dsh.md');
  }
  for (const override of [...EXPECTED_OVERRIDES].filter((file) => /^skills\/.+\/SKILL\.md$/.test(file))) {
    const skillFile = path.join(DIST_PSTACK, override);
    if (!(await requireFile(skillFile, `${override}`))) continue;
    const text = await readFile(skillFile, 'utf8');
    if (!text.includes('<pstack>/docs/harness/dsh.md')) fail(`${override} does not point at <pstack>/docs/harness/dsh.md`);
  }
  const helpPath = path.join(SKILLS_DIR, 'poteto-help', 'SKILL.md');
  if (existsSync(helpPath)) {
    const text = await readFile(helpPath, 'utf8');
    for (const forbidden of ['../../docs/guide', 'agents/poteto-agent.md']) {
      if (text.includes(forbidden)) fail(`poteto-help/SKILL.md still points at unshipped path: ${forbidden}`);
    }
    for (const needle of ['pstack 工作流', 'disable-model-invocation: true']) {
      if (!text.includes(needle)) fail(`poteto-help/SKILL.md is missing DSH adaptation: ${needle}`);
    }
    if (!text.includes('bundled Cursor Team Kit skills')) {
      fail('poteto-help/SKILL.md does not say the Cursor Team Kit skills are bundled');
    }
    if (text.includes('Cursor Team Kit skills and are not bundled')) {
      fail('poteto-help/SKILL.md still says Cursor Team Kit skills are not bundled');
    }
  }
  const setupPath = path.join(SKILLS_DIR, 'setup-pstack', 'SKILL.md');
  if (existsSync(setupPath)) {
    const text = await readFile(setupPath, 'utf8');
    for (const forbidden of ['.cursor/', 'pstack-models.mdc']) {
      if (text.includes(forbidden)) fail(`setup-pstack/SKILL.md still contains Cursor-only model setup: ${forbidden}`);
    }
    if (!text.includes('no role models or budgets to configure')) {
      fail('setup-pstack/SKILL.md does not explain that DSH has no role models or budgets');
    }
  }
  const auditPath = path.join(POTETO_DIR, 'scripts', 'worktree-audit.sh');
  if (existsSync(auditPath)) {
    const text = await readFile(auditPath, 'utf8');
    if (text.includes('.cursor') || text.includes('agent-transcripts')) fail('worktree-audit.sh still reads Cursor transcripts');
    for (const needle of ['dsh_home="${DSH_HOME:-$HOME/.dsh}"', 'transcripts="$dsh_home/sessions"', 'zstdcat', '*.jsonl.zstd', 'rg -l -z']) {
      if (!text.includes(needle)) fail(`worktree-audit.sh is missing DSH adaptation: ${needle}`);
    }
    const mode = (await stat(auditPath)).mode;
    if ((mode & 0o111) === 0) fail('worktree-audit.sh is not executable');
  }
  const githubPath = path.join(POTETO_DIR, 'scripts', 'watch-pr', 'github.ts');
  if (existsSync(githubPath)) {
    const text = await readFile(githubPath, 'utf8');
    for (const forbidden of ['CURSOR_AUTOMATION_ID', 'cursor_automation_id', 'author === "cursor"']) {
      if (text.includes(forbidden)) fail(`watch-pr/github.ts still contains Cursor-only Bugbot logic: ${forbidden}`);
    }
    for (const needle of ['author.includes("bugbot")', '/RUN_ID:\\s*([a-zA-Z0-9_.:-]+)/']) {
      if (!text.includes(needle)) fail(`watch-pr/github.ts is missing adapted Bugbot logic: ${needle}`);
    }
  }
  const githubTestPath = path.join(POTETO_DIR, 'scripts', 'watch-pr', 'github.test.ts');
  if (existsSync(githubTestPath)) {
    const text = await readFile(githubTestPath, 'utf8');
    for (const forbidden of ['CURSOR_AUTOMATION_ID', 'login: "cursor"']) {
      if (text.includes(forbidden)) fail(`watch-pr/github.test.ts still tests Cursor-only Bugbot logic: ${forbidden}`);
    }
    if (!text.includes('login: "bugbot"')) fail('watch-pr/github.test.ts does not cover bugbot-authored comments');
  }
  if (await requireFile(ADAPTER_PATH, 'DSH adapter doc')) {
    const text = await readFile(ADAPTER_PATH, 'utf8');
    if (text.trim() === '') fail('docs/harness/dsh.md is empty');
    const requiredTopics = [
      '`subagent`', '`subagent_fork`', 'worker.md', '`ask_user`', '`skill`', '`todo_write`',
      'timeline_tree', '`interrupt_agent`', 'Bugbot', 'Babysit', 'cloud', 'provider',
      'reasoning_effort', 'readonly: true', 'inline',
      'deslop', 'control-ui', 'control-cli',
    ];
    for (const topic of requiredTopics) {
      if (!text.includes(topic)) fail(`docs/harness/dsh.md does not cover required DSH topic: ${topic}`);
    }
  }
  for (const file of ['LICENSE', 'plugin.json']) {
    await requireFile(path.join(DIST_PSTACK, file), `dist/pstack/${file}`);
  }
  for (const file of ['LICENSE', 'lock.json']) {
    await requireFile(path.join(DIST_PSTACK, 'cursor-team-kit', file), `dist/pstack/cursor-team-kit/${file}`);
  }
  const teamKitLicensePath = path.join(DIST_PSTACK, 'cursor-team-kit', 'LICENSE');
  if (existsSync(teamKitLicensePath)) {
    const license = await readFile(teamKitLicensePath, 'utf8');
    if (!license.includes('MIT License')) fail('dist/pstack/cursor-team-kit/LICENSE does not contain the MIT License notice');
    if (!license.includes('Cursor')) fail('dist/pstack/cursor-team-kit/LICENSE lost the Cursor Team Kit attribution');
  }
  const licensePath = path.join(DIST_PSTACK, 'LICENSE');
  if (existsSync(licensePath)) {
    const license = await readFile(licensePath, 'utf8');
    if (!license.includes('MIT License')) fail('dist/pstack/LICENSE does not contain the MIT License notice');
    if (!license.includes('Lauren Tan')) fail('dist/pstack/LICENSE lost the upstream copyright attribution');
  }
  const pluginPath = path.join(DIST_PSTACK, 'plugin.json');
  if (existsSync(pluginPath)) {
    try {
      const plugin = JSON.parse(await readFile(pluginPath, 'utf8'));
      if (plugin.version !== PINNED_UPSTREAM.version) {
        fail(`dist/pstack/plugin.json version ${JSON.stringify(plugin.version)} does not match pinned ${PINNED_UPSTREAM.version}`);
      }
    } catch (error) {
      fail(`dist/pstack/plugin.json is not valid JSON: ${messageOf(error)}`);
    }
  }
}

async function checkOverridesManifest() {
  if (!existsSync(OVERRIDES_ROOT)) {
    fail('missing overrides/pstack directory');
    return;
  }
  const files = await listFiles(OVERRIDES_ROOT);
  for (const file of files) {
    if (!EXPECTED_OVERRIDES.has(file)) fail(`unexpected override file outside design 4.2: ${file}`);
  }
  for (const expected of EXPECTED_OVERRIDES) {
    if (!files.includes(expected)) fail(`missing override file: ${expected}`);
  }
}

/** Scan Markdown under dist/pstack/skills for relative references. */
async function checkRelativeReferences() {
  if (!existsSync(SKILLS_DIR)) return;
  const vendoredSkills = path.join(CURSOR_TEAM_KIT_ROOT, 'skills');
  const bundledNames = new Set([
    ...(await listSkills(path.join(SNAPSHOT_ROOT, 'skills'))),
    ...(existsSync(vendoredSkills) ? await listSkills(vendoredSkills) : []),
  ]);
  const markdownFiles = (await listFiles(SKILLS_DIR)).filter((file) => file.endsWith('.md'));
  for (const relativeFile of markdownFiles) {
    const absoluteFile = path.join(SKILLS_DIR, relativeFile);
    const text = stripFencedCodeBlocks(await readFile(absoluteFile, 'utf8'));
    const skillName = relativeFile.split('/')[0];
    const skillRoot = path.join(SKILLS_DIR, skillName);
    for (const pattern of REFERENCE_PATTERNS) {
      const regex = new RegExp(pattern.regex.source, 'g');
      for (const match of text.matchAll(regex)) {
        const ref = match[1];
        if (ref === undefined) continue;
        if (pattern.kind === 'file') {
          const target = pattern.relativeTo === 'file'
            ? path.resolve(path.dirname(absoluteFile), ref)
            : path.resolve(skillRoot, ref);
          if (!existsSync(target)) {
            fail(`missing relative reference ${ref} in skills/${relativeFile}`);
          }
          continue;
        }
        const target = pattern.relativeTo === 'file'
          ? path.resolve(path.dirname(absoluteFile), ref)
          : path.resolve(SKILLS_DIR, ref);
        const targetSkill = pattern.relativeTo === 'file' ? ref.split('/')[1] : ref.split('/')[0];
        if (existsSync(target)) continue;
        if (bundledNames.has(targetSkill)) {
          fail(`missing bundled skill reference ${ref} in skills/${relativeFile}`);
        } else if (OUT_OF_SCOPE_SKILLS.has(targetSkill)) {
          const key = `${targetSkill}|${ref}`;
          if (!knownOutOfScope.has(key)) knownOutOfScope.set(key, { ref, file: `skills/${relativeFile}` });
        } else {
          fail(`unresolved relative reference ${ref} in skills/${relativeFile} (not a bundled skill and not a known out-of-scope skill)`);
        }
      }
    }
  }
}

/**
 * Drop fenced code blocks so sample data such as decision-log rows is not scanned as file references.
 * @param {string} text
 * @returns {string}
 */
function stripFencedCodeBlocks(text) {
  let inFence = false;
  /** @type {string[]} */
  const lines = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      lines.push('');
      continue;
    }
    lines.push(inFence ? '' : line);
  }
  return lines.join('\n');
}

async function main() {
  try {
    await verifyPinnedUpstream();
    await verifyPinnedCursorTeamKit();
  } catch (error) {
    fail(messageOf(error));
  }
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'pstack-skills-check-'));
  const freshRoot = path.join(tempRoot, 'pstack');
  try {
    await generateSkills({ outDir: freshRoot });
    await compareWithDist(freshRoot);
  } catch (error) {
    fail(`regeneration check failed: ${messageOf(error)}`);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
  await checkSkillTree();
  await checkPotetoContents();
  await checkAdaptations();
  await checkOverridesManifest();
  await checkRelativeReferences();
  if (knownOutOfScope.size > 0) {
    console.log(`known out-of-scope skill references (allowed): ${knownOutOfScope.size}`);
    for (const entry of [...knownOutOfScope.values()].sort((a, b) => a.ref.localeCompare(b.ref))) {
      console.log(`  - ${entry.ref} (from ${entry.file})`);
    }
  }
  if (errors.length > 0) {
    console.error(`check-skills: ${errors.length} problem(s)`);
    for (const error of errors) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `check-skills: ok (${EXPECTED_SKILL_COUNT} skills = ${EXPECTED_PSTACK_SKILL_COUNT} pstack + ${VENDORED_SKILLS.length} cursor-team-kit, ${EXPECTED_PRINCIPLE_COUNT} principles, ${EXPECTED_PLAYBOOK_COUNT} playbooks, dist/pstack matches a fresh build)`,
  );
}

main().catch((error) => {
  console.error(`check-skills: ${messageOf(error)}`);
  process.exitCode = 1;
});
