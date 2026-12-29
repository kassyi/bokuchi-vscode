/** Starts the installed VS Code / Antigravity with a throwaway profile and runs suite.cjs. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findEditors, runEditor } from '../../scripts/editors.ts';

interface Result { name: string; ok: boolean; ms: number; error?: string; state?: unknown; text?: string }

const here = import.meta.dirname;
const stage = path.resolve(here, '../../../dist/vscode');
const editors = findEditors();
if (editors.length === 0) {
  console.error('code / antigravity-ide was not found.');
  process.exit(1);
}

const outcomes = await Promise.all(
  editors.map(async (editor) => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bokuchi-editor-'));
    const fixtures = path.join(work, 'ws');
    fs.cpSync(path.join(here, 'fixtures'), fixtures, { recursive: true });
    const resultFile = path.join(work, 'result.json');
    await runEditor(editor, [
      '--wait', `--user-data-dir=${path.join(work, 'user')}`, `--extensions-dir=${path.join(work, 'ext')}`,
      `--extensionDevelopmentPath=${stage}`, `--extensionTestsPath=${path.join(here, 'suite.cjs')}`,
      '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', fixtures,
    ], { BOKUCHI_RESULT: resultFile, BOKUCHI_FIXTURES: fixtures }, 110_000);
    const report = fs.existsSync(resultFile)
      ? (JSON.parse(fs.readFileSync(resultFile, 'utf8')) as { version: string; done: boolean; results: Result[] })
      : { version: 'unknown', done: false, results: [] };
    try {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch {
      console.warn(`Could not delete the temporary folder: ${work}`);
    }
    return { editor, ...report };
  }),
);

let failed = false;
for (const { editor, version, done, results } of outcomes) {
  console.log(`== ${editor.name} ${version}`);
  for (const r of results) {
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name} (${r.ms} ms)${r.ok ? '' : ` ${JSON.stringify(r)}`}`);
    failed ||= !r.ok;
  }
  if (!done) {
    console.log('FAIL the suite did not finish');
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
