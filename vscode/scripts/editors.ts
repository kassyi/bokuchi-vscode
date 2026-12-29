import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface Editor { name: string; command: string }

/** Finds editor CLIs on PATH. The output of where.exe depends on the code page, so look at the folders instead. */
export function findEditors(searchPath = process.env.PATH ?? ''): Editor[] {
  const windows = process.platform === 'win32';
  // Windows allows quotes around an entry.
  const folders = searchPath.split(path.delimiter).map((f) => (windows ? f.replaceAll('"', '') : f)).filter(Boolean);
  return ['code', 'antigravity-ide'].flatMap((name) => {
    const command = folders.map((f) => path.join(f, windows ? `${name}.cmd` : name)).find(isExecutable);
    return command ? [{ name, command }] : [];
  });
}

function isExecutable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Runs a CLI and returns its exit code, or -1 when it does not start or times out. */
export function runEditor(editor: Editor, args: string[], env: Record<string, string> = {}, timeout = 120_000): Promise<number> {
  const windows = process.platform === 'win32';
  // A .cmd file only starts through cmd.exe, so quote every argument.
  const quote = (s: string) => `"${s}"`;
  const child = windows
    ? spawn([editor.command, ...args].map(quote).join(' '), { shell: true, stdio: 'ignore', env: { ...process.env, ...env } })
    : spawn(editor.command, args, { stdio: 'ignore', env: { ...process.env, ...env } });
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (windows && child.pid) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F']);
      else child.kill();
      resolve(-1);
    }, timeout);
    const finish = (code: number | null) => {
      clearTimeout(timer);
      resolve(code ?? -1);
    };
    child.on('exit', finish);
    child.on('error', () => finish(-1));
  });
}
