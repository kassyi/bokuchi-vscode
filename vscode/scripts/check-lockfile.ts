/**
 * Checks that vscode/package-lock.json downloads every package from the official registry.
 * A local proxy registry writes its own host into the file on npm install.
 * The upstream script (scripts/check-lockfile-registry.js) covers only the lockfiles of upstream.
 *
 * --fix rewrites the host when the rest of the URL is the usual one. The integrity hashes stay valid.
 */
import fs from 'node:fs';
import path from 'node:path';

const OFFICIAL = 'https://registry.npmjs.org/';
// npm treats a malformed hash like a missing one, so the format matters.
const SHA512 = /^sha512-[A-Za-z0-9+/]{86}==$/;

interface Entry {
  name?: string;
  version?: string;
  resolved?: string;
  integrity?: string;
}

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith('--')) ?? path.resolve(import.meta.dirname, '../package-lock.json');
const lock = JSON.parse(fs.readFileSync(file, 'utf8')) as { packages: Record<string, Entry> };
// The entry with the empty key is the extension itself.
const entries = Object.entries(lock.packages).filter(([key]) => key !== '');

/** The path of the package on a registry, for example "@scope/name/-/name-1.0.0.tgz". */
function tarball(key: string, entry: Entry): string {
  // An alias keeps the real name in the entry.
  const name = entry.name ?? key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
  return `${name}/-/${name.split('/').pop()}-${entry.version}.tgz`;
}

if (args.includes('--fix')) {
  for (const [key, entry] of entries) {
    const rest = /^https?:\/\/[^/]+\/(.+)$/.exec(entry.resolved ?? '')?.[1];
    if (rest === tarball(key, entry)) entry.resolved = OFFICIAL + rest;
  }
  fs.writeFileSync(file, `${JSON.stringify(lock, null, 2)}\n`);
}

const wrong = entries.filter(
  ([key, entry]) => entry.resolved !== OFFICIAL + tarball(key, entry) || !SHA512.test(entry.integrity ?? ''),
);
if (entries.length === 0 || wrong.length > 0) {
  console.error(`${wrong.length} of ${entries.length} packages do not come from ${OFFICIAL} or have no valid hash:`);
  for (const [key, entry] of wrong) console.error(`  ${key}: ${entry.resolved ?? 'no URL'} ${entry.integrity ?? 'no hash'}`);
  console.error('For the host of a proxy, run: npm --prefix vscode run check:lockfile -- --fix');
  process.exit(1);
}
console.log(`All ${entries.length} packages come from ${OFFICIAL}`);
