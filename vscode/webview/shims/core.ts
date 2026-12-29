import { beginRun } from '../run';
import { expandVariables } from '../variables';

/** Replaces @tauri-apps/api/core. Implements only the commands the preview uses; the rest throw. */
export async function invoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  if (command === 'process_markdown') {
    const content = args.content as string;
    const expanded = expandVariables(content, (args.globalVariables ?? {}) as Record<string, string>);
    beginRun(content, expanded);
    return expanded as T;
  }
  throw new Error(`Command is not supported in VS Code: ${command}`);
}

export function convertFileSrc(path: string): string {
  // Only used by Marp, which is disabled.
  throw new Error(`Not supported in VS Code: convertFileSrc(${path})`);
}
