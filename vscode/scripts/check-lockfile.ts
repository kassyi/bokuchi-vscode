/**
 * Checks that vscode/package-lock.json downloads every package from the official registry.
 * A local proxy registry writes its own host into the file on npm install.
 * The upstream script (scripts/check-lockfile-registry.js) covers only the lockfiles of upstream.
 *
 * --fix rewrites the host. The integrity hashes stay valid.
 */
import fs from 'node:fs';
import path from 'node:path';

const OFFICIAL = 'https://registry.npmjs.org/';
const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith('--')) ?? path.resolve(import.meta.dirname, '../package-lock.json');

if (args.includes('--fix')) {
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, text.replace(/("resolved": ")https?:\/\/[^/"]+\//g, `$1${OFFICIAL}`));
}

const { packages } = JSON.parse(fs.readFileSync(file, 'utf8')) as {
  packages: Record<string, { resolved?: string; integrity?: string }>;
};
// The entry with the empty name is the extension itself.
const entries = Object.entries(packages).filter(([name]) => name !== '');
const wrong = entries.filter(([, entry]) => !entry.resolved?.startsWith(OFFICIAL) || !entry.integrity);
if (entries.length === 0 || wrong.length > 0) {
  console.error(`${wrong.length} of ${entries.length} packages do not come from ${OFFICIAL} or have no integrity hash:`);
  for (const [name, entry] of wrong) console.error(`  ${name}: ${entry.resolved ?? 'no URL'}`);
  console.error('Run: npm --prefix vscode run check:lockfile -- --fix');
  process.exit(1);
}
console.log(`All ${entries.length} packages come from ${OFFICIAL}`);
