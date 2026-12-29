/**
 * Checks that no existing upstream file was changed or deleted.
 * New files are allowed because they do not get in the way of merging.
 * .gitignore is exempt because a local tool appends to it.
 */
import { execFileSync } from 'node:child_process';

const base = process.argv[2] ?? 'upstream/main';
const cwd = process.argv[3] ?? import.meta.dirname;
// Treat a rename as a deletion plus an addition.
const touched = execFileSync(
  'git',
  ['-c', 'core.quotePath=false', 'diff', '--no-renames', '--diff-filter=a', '--name-status', `${base}...HEAD`, '--', ':/', ':(top,exclude).gitignore'],
  { encoding: 'utf8', cwd },
).trim();
if (touched) {
  console.error(`Upstream files were changed:\n${touched}`);
  process.exit(1);
}
console.log('No upstream files were changed.');
