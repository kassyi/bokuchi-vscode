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

it('takes the first match and finds nothing in an empty path', () => {
  const first = fakeEditor('first', 0);
  const second = fakeEditor('second', 0);
  expect(findEditors([first, second].map((f) => path.dirname(f)).join(path.delimiter))[0].command).toBe(first);
  expect(findEditors('')).toEqual([]);
});
