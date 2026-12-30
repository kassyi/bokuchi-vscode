/** Starts the installed VS Code / Antigravity with a throwaway profile and runs each suite. Pass a suite name to run only that one. */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { type Editor, findEditors, runEditor } from '../../scripts/editors.ts';

interface Result { name: string; ok: boolean; ms: number; error?: string; state?: unknown; text?: string }

const here = import.meta.dirname;
const stage = path.resolve(here, '../../../dist/vscode');
const suites = process.argv[2] ? [process.argv[2]] : ['suite', 'scroll', 'reading', 'links', 'theme'];
const editors = findEditors();
if (editors.length === 0) {
  console.error('code / antigravity-ide was not found.');
  process.exit(1);
}

/** Finds a free port, so that the suite can click in the windows of the editor. */
const freePort = () => new Promise<number>((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address() as net.AddressInfo;
    server.close(() => resolve(port));
  });
});

async function run(editor: Editor, suite: string) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bokuchi-editor-'));
  const fixtures = path.join(work, 'ws');
  fs.cpSync(path.join(here, 'fixtures'), fixtures, { recursive: true });
  const port = await freePort();
  const resultFile = path.join(work, 'result.json');
  await runEditor(editor, [
    '--wait', `--user-data-dir=${path.join(work, 'user')}`, `--extensions-dir=${path.join(work, 'ext')}`,
    `--extensionDevelopmentPath=${stage}`, ...(suite === 'links' ? [`--extensionDevelopmentPath=${path.join(here, 'claude')}`] : []),
    `--extensionTestsPath=${path.join(here, `${suite}.cjs`)}`,
    `--remote-debugging-port=${port}`, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', fixtures,
  ], { BOKUCHI_RESULT: resultFile, BOKUCHI_FIXTURES: fixtures, BOKUCHI_PORT: String(port) }, 110_000);
  const report = fs.existsSync(resultFile)
    ? (JSON.parse(fs.readFileSync(resultFile, 'utf8')) as { version: string; done: boolean; results: Result[] })
    : { version: 'unknown', done: false, results: [] };
  try {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {
    console.warn(`Could not delete the temporary folder: ${work}`);
  }
  return { editor, suite, ...report };
}

// The suites of one editor run in turn, because they would take the focus from each other.
const outcomes = (
  await Promise.all(
    editors.map(async (editor) => {
      const reports = [];
      for (const suite of suites) reports.push(await run(editor, suite));
      return reports;
    }),
  )
).flat();

let failed = false;
for (const { editor, suite, version, done, results } of outcomes) {
  console.log(`== ${editor.name} ${version}: ${suite}`);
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
