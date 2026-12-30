/** Creates the .vsix from the built dist/vscode. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const here = path.resolve(import.meta.dirname, '..');
const stage = path.resolve(here, '../dist/vscode');
for (const file of ['extension.js', 'webview/index.html']) {
  if (!fs.existsSync(path.join(stage, file))) throw new Error(`${file} is missing. Run npm run build first.`);
}

const manifest = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));
// extension.js is CommonJS.
delete manifest.type;
delete manifest.scripts;
delete manifest.devDependencies;
delete manifest.overrides;
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(manifest, null, 2));
for (const file of ['README.md', 'package.nls.json', 'package.nls.ja.json', 'l10n']) {
  fs.cpSync(path.join(here, file), path.join(stage, file), { recursive: true });
}
// The extension page needs absolute image URLs. vsce would miss both the vscode/ folder and srcset.
const readme = path.join(stage, 'README.md');
const images = `${manifest.repository.url}/raw/main/vscode/docs/images/`;
fs.writeFileSync(readme, fs.readFileSync(readme, 'utf8').replaceAll('"docs/images/', `"${images}`));
fs.copyFileSync(path.join(here, '../LICENSE'), path.join(stage, 'LICENSE'));

if (!process.argv.includes('--stage-only')) {
  const output = path.resolve(stage, '../bokuchi-vscode.vsix');
  const vsce = path.join(here, 'node_modules/@vscode/vsce/vsce');
  const args = [vsce, 'package', '--no-dependencies', '--out', output];
  execFileSync(process.execPath, args, { cwd: stage, stdio: 'inherit' });
}
