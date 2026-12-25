#!/usr/bin/env node
// Verify the package manifest, cordis patch wiring, metadata assets, docs and entry points.
// YAML is scanned line-by-line on purpose: this script adds no YAML parser dependency.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PACKAGE_NAME = 'dsh-pstack-workflow';
const EXPECTED_ROWS = ['pstack-workflow', 'pstack-workflow-skills'];
const SKILL_PROVIDER_NAME = '@deepseek-ai/dsh-skill-filesystem';
const RUNTIME_PATHS = [
  'index.js',
  'client.js',
  'lib',
  'dist',
  'scripts',
  'upstream/lock.json',
  'upstream/cursor-team-kit/lock.json',
  'cordis.patch.yml',
  'locale',
  'icon.svg',
];
const MAX_ICON_BYTES = 256 * 1024;
const INJECT_SERVICES = ['tools', 'skills', 'webServer', 'storageDomain'];
const LOCALE_FILES = ['locale/en.json', 'locale/zh.json'];
const DOC_FILES = ['README.md', 'AGENTS.md'];

/** @param {unknown} error */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/** @param {unknown} value */
function formatValue(value) {
  return value === undefined ? '（缺失）' : JSON.stringify(value);
}

/** @param {string} root @param {string} target */
function isInside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Strip surrounding YAML quotes or a trailing comment from a simple scalar. @param {string} raw */
function unquoteScalar(raw) {
  const value = raw.trim();
  if (value.startsWith('"')) {
    const end = value.indexOf('"', 1);
    return end === -1 ? value.slice(1) : value.slice(1, end);
  }
  if (value.startsWith("'")) {
    const end = value.indexOf("'", 1);
    return end === -1 ? value.slice(1) : value.slice(1, end);
  }
  const comment = value.indexOf(' #');
  return (comment === -1 ? value : value.slice(0, comment)).trim();
}

/** Read a scalar field from a parsed patch row. @param {{ fields: Record<string, string> }} row @param {string} key */
function scalarField(row, key) {
  const raw = row.fields[key];
  return typeof raw === 'string' ? unquoteScalar(raw) : undefined;
}

/**
 * Line-scan cordis.patch.yml rows: each `- id:` row owns the fields that follow it.
 * @param {string} text
 * @returns {{ id: string, fields: Record<string, string> }[]}
 */
function parsePatchRows(text) {
  /** @type {{ id: string, fields: Record<string, string> }[]} */
  const rows = [];
  /** @type {{ id: string, fields: Record<string, string> } | null} */
  let current = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, '');
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const rowMatch = /^\s*-\s+id:\s*(.*)$/.exec(line);
    if (rowMatch) {
      current = { id: unquoteScalar(rowMatch[1]), fields: {} };
      rows.push(current);
      continue;
    }
    if (current === null) continue;
    if (/^\s*-\s+/.test(line)) {
      current = null;
      continue;
    }
    const fieldMatch = /^\s*([A-Za-z][A-Za-z0-9_]*):\s*(.*)$/.exec(line);
    if (fieldMatch && !(fieldMatch[1] in current.fields)) {
      current.fields[fieldMatch[1]] = fieldMatch[2].trim();
    }
  }
  return rows;
}

/**
 * Expand an exports target: plain paths must exist; a single `*` matches file names in a directory.
 * @param {string} root
 * @param {string} target
 * @returns {string[]}
 */
function expandExportTarget(root, target) {
  const starIndex = target.indexOf('*');
  if (starIndex === -1) {
    const resolved = path.resolve(root, target);
    return isInside(root, resolved) && existsSync(resolved) ? [target] : [];
  }
  const slashIndex = target.lastIndexOf('/', starIndex);
  const dirPart = slashIndex === -1 ? '.' : target.slice(0, slashIndex);
  const filePattern = target.slice(slashIndex + 1);
  const dir = path.resolve(root, dirPart);
  if (!isInside(root, dir) || !existsSync(dir) || !statSync(dir).isDirectory()) return [];
  const segments = filePattern.split('*').map((segment) => segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const matcher = new RegExp(`^${segments.join('[^/]+')}$`);
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && matcher.test(entry.name))
    .map((entry) => path.posix.join(dirPart, entry.name));
}

/** @param {string} expression @param {string} patchPath */
function evaluateBundledSkillDir(expression, patchPath) {
  let evaluator;
  try {
    evaluator = new Function('baseUrl', `return (${expression});`);
  } catch (error) {
    throw new Error(`bundledSkillDir 表达式无法解析：${messageOf(error)}`, { cause: error });
  }
  const baseUrl = pathToFileURL(patchPath).href;
  return evaluator(baseUrl);
}

/** @param {string} root @param {string[]} failures */
function checkPackageManifest(root, failures) {
  const pkgPath = path.join(root, 'package.json');
  /** @type {any} */
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  } catch (error) {
    failures.push(`无法读取或解析 package.json：${messageOf(error)}`);
    return;
  }
  if (pkg === null || typeof pkg !== 'object' || Array.isArray(pkg)) {
    failures.push('package.json 必须是 JSON 对象');
    return;
  }
  if (pkg.name !== PACKAGE_NAME) {
    failures.push(`package.json name 必须为 ${PACKAGE_NAME}，实际为 ${formatValue(pkg.name)}`);
  }
  if (pkg.type !== 'module') {
    failures.push(`package.json type 必须为 "module"，实际为 ${formatValue(pkg.type)}`);
  }
  const patch = pkg?.dsh?.bundle?.patch;
  if (typeof patch !== 'string' || patch.length === 0) {
    failures.push('package.json 缺少字符串字段 dsh.bundle.patch');
  } else if (!existsSync(path.resolve(root, patch))) {
    failures.push(`dsh.bundle.patch 指向的文件不存在：${patch}`);
  }
  const platform = pkg?.dsh?.client?.platform;
  if (platform !== 'web') {
    failures.push(`dsh.client.platform 必须为 "web"，实际为 ${formatValue(platform)}`);
  }
  if (pkg.exports === null || typeof pkg.exports !== 'object' || Array.isArray(pkg.exports)) {
    failures.push('package.json 缺少 exports 对象');
  } else {
    const exportEntries = Object.entries(pkg.exports);
    if (exportEntries.length === 0) failures.push('package.json exports 为空');
    for (const [key, target] of exportEntries) {
      if (typeof target !== 'string') {
        failures.push(`exports[${JSON.stringify(key)}] 必须是字符串路径`);
        continue;
      }
      if (!target.startsWith('./')) {
        failures.push(`exports[${JSON.stringify(key)}] 必须以 "./" 开头：${target}`);
        continue;
      }
      const matches = expandExportTarget(root, target);
      if (matches.length === 0) failures.push(`exports[${JSON.stringify(key)}] 目标不存在或未匹配任何文件：${target}`);
    }
    const clientTarget = typeof pkg.exports['./client'] === 'string' ? pkg.exports['./client'] : null;
    if (clientTarget === null) {
      failures.push('exports 缺少 "./client" 入口');
    } else if (!existsSync(path.resolve(root, clientTarget))) {
      failures.push(`exports["./client"] 指向的客户端模块不存在：${clientTarget}`);
    }
  }
  if (!Array.isArray(pkg.files)) {
    failures.push('package.json 缺少 files 数组');
  } else {
    const listed = new Set(pkg.files.filter((entry) => typeof entry === 'string'));
    for (const required of RUNTIME_PATHS) {
      if (!listed.has(required)) failures.push(`files 缺少运行期路径：${required}`);
      if (!existsSync(path.resolve(root, required))) failures.push(`运行期路径不存在：${required}`);
    }
    for (const entry of listed) {
      if (!existsSync(path.resolve(root, entry))) failures.push(`files 条目不存在：${entry}`);
    }
  }
}

/** @param {string} root @param {string[]} failures */
function checkPatch(root, failures) {
  const patchPath = path.join(root, 'cordis.patch.yml');
  if (!existsSync(patchPath)) {
    failures.push('缺少 cordis.patch.yml');
    return;
  }
  let text;
  try {
    text = readFileSync(patchPath, 'utf8');
  } catch (error) {
    failures.push(`无法读取 cordis.patch.yml：${messageOf(error)}`);
    return;
  }
  const rows = parsePatchRows(text);
  const ids = rows.map((row) => row.id);
  if (ids.length !== EXPECTED_ROWS.length || EXPECTED_ROWS.some((id) => !ids.includes(id))) {
    failures.push(`cordis.patch.yml 行 id 必须恰好为 ${EXPECTED_ROWS.join('、')}，实际为 ${ids.join('、') || '（无）'}`);
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  const mainRow = byId.get('pstack-workflow');
  if (!mainRow) {
    failures.push('cordis.patch.yml 缺少 id 为 pstack-workflow 的行');
  } else if (scalarField(mainRow, 'name') !== PACKAGE_NAME) {
    failures.push(`pstack-workflow 行 name 必须为 ${PACKAGE_NAME}，实际为 ${formatValue(scalarField(mainRow, 'name'))}`);
  }
  const skillsRow = byId.get('pstack-workflow-skills');
  if (!skillsRow) {
    failures.push('cordis.patch.yml 缺少 id 为 pstack-workflow-skills 的行');
    return;
  }
  if (scalarField(skillsRow, 'name') !== SKILL_PROVIDER_NAME) {
    failures.push(`pstack-workflow-skills 行 name 必须为 ${SKILL_PROVIDER_NAME}，实际为 ${formatValue(scalarField(skillsRow, 'name'))}`);
  }
  if (scalarField(skillsRow, 'providerName') !== 'pstack-workflow') {
    failures.push(`providerName 必须为 pstack-workflow，实际为 ${formatValue(scalarField(skillsRow, 'providerName'))}`);
  }
  if (scalarField(skillsRow, 'includeDefaultRoots') !== 'false') {
    failures.push(`includeDefaultRoots 必须为 false，实际为 ${formatValue(scalarField(skillsRow, 'includeDefaultRoots'))}`);
  }
  if (scalarField(skillsRow, 'watch') !== 'false') {
    failures.push(`watch 必须为 false，实际为 ${formatValue(scalarField(skillsRow, 'watch'))}`);
  }
  const rawDir = skillsRow.fields.bundledSkillDir;
  if (typeof rawDir !== 'string' || rawDir.length === 0) {
    failures.push('pstack-workflow-skills 行缺少 bundledSkillDir');
    return;
  }
  const tagMatch = /^!!js\s+([\s\S]+)$/.exec(rawDir);
  if (!tagMatch) {
    failures.push('bundledSkillDir 必须是以 !!js 开头的表达式');
    return;
  }
  const expression = tagMatch[1].trim();
  if (!expression.includes(PACKAGE_NAME)) {
    failures.push(`bundledSkillDir 表达式必须通过本包名 ${PACKAGE_NAME} 定位 package.json`);
  }
  const expectedSkillDir = path.resolve(root, 'dist', 'pstack', 'skills');
  const expectedSkillEntry = path.join(expectedSkillDir, 'poteto-mode', 'SKILL.md');
  if (!existsSync(expectedSkillEntry)) {
    failures.push(`随包技能入口不存在：${expectedSkillEntry}（需先执行 pnpm run build）`);
  }
  let resolved;
  try {
    resolved = evaluateBundledSkillDir(expression, patchPath);
  } catch (error) {
    failures.push(messageOf(error));
    return;
  }
  if (typeof resolved !== 'string' || resolved.length === 0) {
    failures.push(`bundledSkillDir 表达式未解析出目录字符串：${formatValue(resolved)}`);
    return;
  }
  if (path.resolve(resolved) !== expectedSkillDir) {
    failures.push(`bundledSkillDir 解析为 ${resolved}，预期为 ${expectedSkillDir}`);
  }
}

/** @param {string} root @param {string[]} failures */
function checkLocale(root, failures) {
  for (const rel of LOCALE_FILES) {
    const file = path.join(root, rel);
    if (!existsSync(file)) {
      failures.push(`缺少 ${rel}`);
      continue;
    }
    /** @type {any} */
    let data;
    try {
      data = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      failures.push(`${rel} 不是合法 JSON：${messageOf(error)}`);
      continue;
    }
    const meta = data?.meta;
    if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) {
      failures.push(`${rel} 缺少 meta 对象`);
      continue;
    }
    for (const field of ['title', 'description']) {
      const value = meta[field];
      if (typeof value !== 'string' || value.trim() === '') {
        failures.push(`${rel} 的 meta.${field} 必须是非空字符串`);
      }
    }
  }
}

/** @param {string} root @param {string[]} failures */
function checkIcon(root, failures) {
  const iconPath = path.join(root, 'icon.svg');
  if (!existsSync(iconPath)) {
    failures.push('缺少 icon.svg');
    return;
  }
  const info = statSync(iconPath);
  if (!info.isFile()) {
    failures.push('icon.svg 必须是普通文件');
    return;
  }
  if (info.size > MAX_ICON_BYTES) failures.push(`icon.svg 超过 256 KiB：${info.size} 字节`);
  const text = readFileSync(iconPath, 'utf8');
  if (!text.startsWith('<svg')) failures.push('icon.svg 必须以 <svg 开头');
}

/** @param {string} root @param {string[]} failures */
function checkDocs(root, failures) {
  for (const doc of DOC_FILES) {
    const file = path.join(root, doc);
    if (!existsSync(file)) {
      failures.push(`缺少 ${doc}`);
      continue;
    }
    if (!statSync(file).isFile() || statSync(file).size === 0) failures.push(`${doc} 必须是非空文件`);
  }
}

/** @param {string} root @param {string[]} failures */
function checkEntries(root, failures) {
  const clientPath = path.join(root, 'client.js');
  if (!existsSync(clientPath)) {
    failures.push('缺少 client.js');
  } else {
    const text = readFileSync(clientPath, 'utf8');
    if (!/id:\s*['"]dsh-pstack-workflow['"]/.test(text)) {
      failures.push("client.js 必须包含模块 id 'dsh-pstack-workflow'");
    }
    if (!text.includes('settings.section')) failures.push('client.js 必须注册 settings.section 槽');
  }
  const indexPath = path.join(root, 'index.js');
  if (!existsSync(indexPath)) {
    failures.push('缺少 index.js');
  } else {
    const text = readFileSync(indexPath, 'utf8');
    if (!/export\s+async\s+function\s+apply\s*\(/.test(text)) {
      failures.push('index.js 必须导出 export async function apply(ctx)');
    }
    const injectMatch = /export\s+const\s+inject\s*=\s*\[([^\]]*)\]/.exec(text);
    if (!injectMatch) {
      failures.push('index.js 必须导出 export const inject = [...]');
    } else {
      const services = [...injectMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((match) => match[1]);
      for (const service of INJECT_SERVICES) {
        if (!services.includes(service)) failures.push(`index.js inject 缺少服务：${service}`);
      }
    }
  }
}

/** Run every manifest check and return the failure list. @param {string} [root] @returns {string[]} */
export function runManifestCheck(root = REPO_ROOT) {
  /** @type {string[]} */
  const failures = [];
  checkPackageManifest(root, failures);
  checkPatch(root, failures);
  checkLocale(root, failures);
  checkIcon(root, failures);
  checkDocs(root, failures);
  checkEntries(root, failures);
  return failures;
}

function main() {
  const failures = runManifestCheck();
  if (failures.length > 0) {
    console.error(`check-manifest: 失败（${failures.length} 项）：`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
    return;
  }
  console.log(`check-manifest: ok (${PACKAGE_NAME})`);
}

const invokedDirectly = process.argv[1] !== undefined && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) main();
