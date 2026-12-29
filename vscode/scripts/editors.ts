import { spawn, spawnSync } from 'node:child_process';

export interface Editor { name: string; command: string }

/** Finds editor CLIs on PATH. */
export function findEditors(): Editor[] {
  const windows = process.platform === 'win32';
  return ['code', 'antigravity-ide'].flatMap((name) => {
    const found = spawnSync(windows ? 'where.exe' : 'which', [name], { encoding: 'utf8' });
    if (found.status !== 0) return [];
    const paths = found.stdout.split(/\r?\n/).filter(Boolean);
    const command = windows ? paths.find((p) => p.toLowerCase().endsWith('.cmd')) : paths[0];
    return command ? [{ name, command }] : [];
  });
}

/** Runs a CLI and returns its exit code, or -1 on timeout. */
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
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code ?? -1);
    });
  });
}
