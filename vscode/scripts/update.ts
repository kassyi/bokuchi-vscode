/**
 * Brings in upstream updates.
 *
 * Merges, builds and tests in a temporary worktree. Only when everything passes does it move main
 * and install into the editors. On failure, the working tree and installed extension stay as they were.
 *
 *   --no-install     do not install into the editors
 *   --skip-editor    skip the tests that launch the editors
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findEditors, runEditor } from './editors.ts';

const UPSTREAM = 'https://github.com/Bokuchi-Editor/bokuchi';
const flags = new Set(process.argv.slice(2));
const repo = git(import.meta.dirname, 'rev-parse', '--show-toplevel');

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}
function stop(message: string): never {
  console.error(`\n${message}`);
  process.exit(1);
}

if (git(repo, 'status', '--porcelain')) stop('There are uncommitted changes. Commit or stash them first.');
if (git(repo, 'branch', '--show-current') !== 'main') stop('Run this on the main branch.');
if (!git(repo, 'remote').split('\n').includes('upstream')) git(repo, 'remote', 'add', 'upstream', UPSTREAM);
console.log('Fetching upstream...');
git(repo, 'fetch', '--no-tags', 'upstream', 'main');

const incoming = git(repo, 'log', '--oneline', 'HEAD..upstream/main');
if (!incoming) {
  console.log('Already up to date.');
  process.exit(0);
}
console.log(`Commits to merge:\n${incoming}\n`);

const tree = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bokuchi-update-')), 'repo');
git(repo, 'worktree', 'add', '--detach', tree, 'HEAD');

function fail(name: string): never {
  stop(
    `"${name}" failed. main and the installed extension were not changed.\n` +
      `Worktree for investigation: ${tree}\nTo remove it: git worktree remove --force "${tree}"`,
  );
}

function step(name: string, script: string): void {
  console.log(`\n--- ${name}`);
  // npm is a .cmd on Windows, so start it through a shell.
  const result = spawnSync(`npm run ${script}`, { cwd: path.join(tree, 'vscode'), stdio: 'inherit', shell: true });
  if (result.status !== 0) fail(name);
}

/** Installs dependencies in parallel. CI runs the vulnerability audit. */
async function install(): Promise<void> {
  console.log('\n--- Dependencies (this can take a few minutes)');
  const codes = await Promise.all(
    [tree, path.join(tree, 'vscode')].map(
      (cwd) =>
        new Promise<number | null>((resolve) => {
          spawn('npm ci --prefer-offline --no-audit --no-fund', { cwd, stdio: 'inherit', shell: true }).on('exit', resolve);
        }),
    ),
  );
  if (codes.some((code) => code !== 0)) fail('Dependencies');
}

console.log('\n--- merge');
if (spawnSync('git', ['merge', '--no-edit', 'upstream/main'], { cwd: tree, stdio: 'inherit' }).status !== 0) fail('merge');
step('Scope check', 'check:scope');
await install();
step('Build', 'build');
step('Unit tests', 'test:unit');
step('Contract tests', 'test:webview');
step('Package', 'package');
if (!flags.has('--skip-editor')) step('Editor tests', 'test:editor');

const vsix = path.join(repo, 'dist/bokuchi-vscode.vsix');
fs.mkdirSync(path.dirname(vsix), { recursive: true });
fs.copyFileSync(path.join(tree, 'dist/bokuchi-vscode.vsix'), vsix);
git(repo, 'merge', '--ff-only', git(tree, 'rev-parse', 'HEAD'));
git(repo, 'worktree', 'remove', '--force', tree);
console.log('\nmain is up to date (not pushed).');

if (!flags.has('--no-install')) {
  for (const editor of findEditors()) {
    const code = await runEditor(editor, ['--install-extension', vsix, '--force']);
    console.log(code === 0 ? `Installed into ${editor.name}.` : `Could not install into ${editor.name} (exit code ${code}).`);
    if (code !== 0) process.exitCode = 1;
  }
  console.log('Reload any open editor windows.');
}
