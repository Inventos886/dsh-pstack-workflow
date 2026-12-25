#!/usr/bin/env node
// Regenerate dist/pstack from the pinned upstream snapshot plus overrides.
// Output is deterministic: directory walks are sorted and no timestamps are written.

import { cp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PINNED_CURSOR_TEAM_KIT, PINNED_UPSTREAM } from '../lib/upstream.js';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const UPSTREAM_ROOT = path.join(REPO_ROOT, 'upstream');
export const SNAPSHOT_ROOT = path.join(UPSTREAM_ROOT, 'pstack');
export const CURSOR_TEAM_KIT_ROOT = path.join(UPSTREAM_ROOT, 'cursor-team-kit');
export const OVERRIDES_ROOT = path.join(REPO_ROOT, 'overrides', 'pstack');
export const DIST_PSTACK = path.join(REPO_ROOT, 'dist', 'pstack');
export const POTETO_SKILL_NAME = 'poteto-mode';
export const PRINCIPLE_SKILL_PREFIX = 'principle-';

/** @param {unknown} error */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/** @param {string} parent @param {string} child */
function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Read and parse upstream/lock.json. @returns {Promise<Record<string, unknown>>} */
export async function readUpstreamLock() {
  const lockPath = path.join(UPSTREAM_ROOT, 'lock.json');
  let text;
  try {
    text = await readFile(lockPath, 'utf8');
  } catch (error) {
    throw new Error(`cannot read upstream/lock.json: ${messageOf(error)}`, { cause: error });
  }
  let lock;
  try {
    lock = JSON.parse(text);
  } catch (error) {
    throw new Error(`upstream/lock.json is not valid JSON: ${messageOf(error)}`, { cause: error });
  }
  if (lock === null || typeof lock !== 'object' || Array.isArray(lock)) {
    throw new Error('upstream/lock.json must contain a JSON object');
  }
  return lock;
}

/** Throw when upstream/lock.json disagrees with lib/upstream.js. */
export async function verifyPinnedUpstream() {
  const lock = await readUpstreamLock();
  /** @type {string[]} */
  const mismatches = [];
  if (lock.pstackVersion !== PINNED_UPSTREAM.version) {
    mismatches.push(`pstackVersion ${JSON.stringify(lock.pstackVersion)} != ${JSON.stringify(PINNED_UPSTREAM.version)}`);
  }
  if (lock.commit !== PINNED_UPSTREAM.commit) {
    mismatches.push(`commit ${JSON.stringify(lock.commit)} != ${JSON.stringify(PINNED_UPSTREAM.commit)}`);
  }
  if (lock.source !== PINNED_UPSTREAM.source) {
    mismatches.push(`source ${JSON.stringify(lock.source)} != ${JSON.stringify(PINNED_UPSTREAM.source)}`);
  }
  if (mismatches.length > 0) {
    throw new Error(`upstream/lock.json does not match lib/upstream.js PINNED_UPSTREAM: ${mismatches.join('; ')}`);
  }
  return lock;
}

/** Read and parse upstream/cursor-team-kit/lock.json. @returns {Promise<Record<string, unknown>>} */
export async function readCursorTeamKitLock() {
  const lockPath = path.join(CURSOR_TEAM_KIT_ROOT, 'lock.json');
  let text;
  try {
    text = await readFile(lockPath, 'utf8');
  } catch (error) {
    throw new Error(`cannot read upstream/cursor-team-kit/lock.json: ${messageOf(error)}`, { cause: error });
  }
  let lock;
  try {
    lock = JSON.parse(text);
  } catch (error) {
    throw new Error(`upstream/cursor-team-kit/lock.json is not valid JSON: ${messageOf(error)}`, { cause: error });
  }
  if (lock === null || typeof lock !== 'object' || Array.isArray(lock)) {
    throw new Error('upstream/cursor-team-kit/lock.json must contain a JSON object');
  }
  return lock;
}

/** Throw when upstream/cursor-team-kit/lock.json disagrees with lib/upstream.js PINNED_CURSOR_TEAM_KIT. */
export async function verifyPinnedCursorTeamKit() {
  const lock = await readCursorTeamKitLock();
  /** @type {string[]} */
  const mismatches = [];
  if (lock.source !== PINNED_CURSOR_TEAM_KIT.source) {
    mismatches.push(`source ${JSON.stringify(lock.source)} != ${JSON.stringify(PINNED_CURSOR_TEAM_KIT.source)}`);
  }
  if (lock.commit !== PINNED_CURSOR_TEAM_KIT.commit) {
    mismatches.push(`commit ${JSON.stringify(lock.commit)} != ${JSON.stringify(PINNED_CURSOR_TEAM_KIT.commit)}`);
  }
  if (lock.path !== PINNED_CURSOR_TEAM_KIT.path) {
    mismatches.push(`path ${JSON.stringify(lock.path)} != ${JSON.stringify(PINNED_CURSOR_TEAM_KIT.path)}`);
  }
  const lockSkills = Array.isArray(lock.skills)
    ? lock.skills.filter((name) => typeof name === 'string').sort()
    : [];
  const expectedSkills = [...PINNED_CURSOR_TEAM_KIT.skills].sort();
  if (JSON.stringify(lockSkills) !== JSON.stringify(expectedSkills)) {
    mismatches.push(`skills ${JSON.stringify(lockSkills)} != ${JSON.stringify(expectedSkills)}`);
  }
  if (mismatches.length > 0) {
    throw new Error(
      `upstream/cursor-team-kit/lock.json does not match lib/upstream.js PINNED_CURSOR_TEAM_KIT: ${mismatches.join('; ')}`,
    );
  }
  return lock;
}

/** Sorted skill directory names under an upstream skills directory. @param {string} skillsRoot @returns {Promise<string[]>} */
export async function listSkills(skillsRoot) {
  const entries = await readdir(skillsRoot, { withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  return names;
}

/** Recursively overlay overrides/pstack onto a generated tree in sorted order. */
async function overlayDirectory(sourceDir, targetDir) {
  /** @type {import('node:fs').Dirent[]} */
  const entries = (await readdir(sourceDir, { withFileTypes: true })).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (const entry of entries) {
    const source = path.join(sourceDir, entry.name);
    const target = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      await mkdir(target, { recursive: true });
      await overlayDirectory(source, target);
    } else if (entry.isFile()) {
      await mkdir(path.dirname(target), { recursive: true });
      await cp(source, target, { force: true });
    } else {
      throw new Error(`unsupported non-file entry in overrides/pstack: ${path.relative(REPO_ROOT, source)}`);
    }
  }
}

/** Refuse to clear anything except dist/pstack or a directory inside the OS temp dir. */
function assertSafeOutputDir(target) {
  if (target === path.resolve(DIST_PSTACK)) return;
  const tempRoot = path.resolve(os.tmpdir());
  if (target !== tempRoot && isInside(tempRoot, target)) return;
  throw new Error(`refusing to regenerate outside dist/pstack or the OS temp dir: ${target}`);
}

/** Build the skill tree at outDir (default dist/pstack). */
export async function generateSkills({ outDir = DIST_PSTACK } = {}) {
  const lock = await verifyPinnedUpstream();
  const vendoredLock = await verifyPinnedCursorTeamKit();
  const target = path.resolve(outDir);
  assertSafeOutputDir(target);
  const upstreamSkills = path.join(SNAPSHOT_ROOT, 'skills');
  if (!existsSync(upstreamSkills)) {
    throw new Error(`missing upstream snapshot directory: ${path.relative(REPO_ROOT, upstreamSkills)}`);
  }
  const skillNames = await listSkills(upstreamSkills);
  if (skillNames.length === 0) {
    throw new Error('no skills found under upstream/pstack/skills');
  }
  await rm(target, { recursive: true, force: true });
  await mkdir(path.join(target, 'skills'), { recursive: true });
  for (const file of ['LICENSE', 'plugin.json']) {
    const source = path.join(SNAPSHOT_ROOT, file);
    if (!existsSync(source)) {
      throw new Error(`missing upstream snapshot file: upstream/pstack/${file}`);
    }
    await cp(source, path.join(target, file), { force: true });
  }
  for (const name of skillNames) {
    await cp(path.join(upstreamSkills, name), path.join(target, 'skills', name), { recursive: true, force: true });
  }
  const cursorTeamKitSkills = path.join(CURSOR_TEAM_KIT_ROOT, 'skills');
  if (!existsSync(cursorTeamKitSkills)) {
    throw new Error(`missing cursor-team-kit snapshot directory: ${path.relative(REPO_ROOT, cursorTeamKitSkills)}`);
  }
  const vendoredSkillNames = [];
  for (const name of PINNED_CURSOR_TEAM_KIT.skills) {
    if (skillNames.includes(name)) {
      throw new Error(`cursor-team-kit skill collides with pstack skill: ${name}`);
    }
    const source = path.join(cursorTeamKitSkills, name);
    if (!existsSync(path.join(source, 'SKILL.md'))) {
      throw new Error(`missing cursor-team-kit skill: upstream/cursor-team-kit/skills/${name}/SKILL.md`);
    }
    await cp(source, path.join(target, 'skills', name), { recursive: true, force: true });
    vendoredSkillNames.push(name);
  }
  const cursorTeamKitOut = path.join(target, 'cursor-team-kit');
  await mkdir(cursorTeamKitOut, { recursive: true });
  for (const file of ['LICENSE', 'lock.json']) {
    const source = path.join(CURSOR_TEAM_KIT_ROOT, file);
    if (!existsSync(source)) {
      throw new Error(`missing cursor-team-kit snapshot file: upstream/cursor-team-kit/${file}`);
    }
    await cp(source, path.join(cursorTeamKitOut, file), { force: true });
  }
  if (existsSync(OVERRIDES_ROOT)) {
    await overlayDirectory(OVERRIDES_ROOT, target);
  }
  return {
    outDir: target,
    skills: [...skillNames, ...vendoredSkillNames].sort(),
    pstackSkills: skillNames,
    vendoredSkills: vendoredSkillNames,
    lock,
    vendoredLock,
  };
}

async function main() {
  const args = process.argv.slice(2);
  let outDir = DIST_PSTACK;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--out') {
      const value = args[index + 1];
      if (value === undefined || value === '') throw new Error('--out needs a directory');
      outDir = path.resolve(value);
      index += 1;
    } else {
      throw new Error(`unknown argument: ${args[index]}`);
    }
  }
  const result = await generateSkills({ outDir });
  const shown = path.relative(REPO_ROOT, result.outDir) || '.';
  console.log(
    `generated ${result.skills.length} skills at ${shown} (pstack ${String(result.lock.pstackVersion)} + cursor-team-kit ${result.vendoredSkills.length})`,
  );
}

const invokedDirectly = process.argv[1] !== undefined && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`generate-skills: ${messageOf(error)}`);
    process.exitCode = 1;
  });
}
