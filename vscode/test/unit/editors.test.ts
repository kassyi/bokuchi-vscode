import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { findEditors, runEditor } from '../../scripts/editors';

const windows = process.platform === 'win32';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bokuchi-editors-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

function fakeEditor(folder: string, exitCode: number): string {
  const file = path.join(root, folder, windows ? 'code.cmd' : 'code');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, windows ? `@exit /b ${exitCode}\r\n` : `#!/bin/sh\nexit ${exitCode}\n`, { mode: 0o755 });
  return file;
}

it('finds and runs an editor in a folder with spaces and Japanese characters', async () => {
  const command = fakeEditor('日本語 フォルダー', 3);
  const editors = findEditors(['', path.join(root, 'missing'), path.dirname(command)].join(path.delimiter));
  expect(editors).toEqual([{ name: 'code', command }]);
  expect(await runEditor(editors[0], ['--version'])).toBe(3);
});

it.each(['win32', 'linux'])('reports a failure when the editor is gone on %s', async (platform) => {
  // Windows starts a shell, which fails with an exit code. Elsewhere the process emits an error.
  if (platform === 'win32' && !windows) return;
  // Without an extension, because Windows refuses to start a .cmd file without a shell.
  const command = path.join(root, 'removed', 'code');
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
  let result: Promise<number>;
  Object.defineProperty(process, 'platform', { ...original, value: platform });
  try {
    result = runEditor({ name: 'code', command }, []);
  } finally {
    Object.defineProperty(process, 'platform', original);
  }
  expect(await result).not.toBe(0);
});

it('takes the first match and finds nothing in an empty path', () => {
  const first = fakeEditor('first', 0);
  const second = fakeEditor('second', 0);
  expect(findEditors([first, second].map((f) => path.dirname(f)).join(path.delimiter))[0].command).toBe(first);
  expect(findEditors('')).toEqual([]);
});
