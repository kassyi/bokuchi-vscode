import { createRequire } from 'node:module';
import path from 'node:path';
import * as vscode from 'vscode';

const CLAUDE_EXTENSION = 'anthropic.claude-code';

export function isMarkdownFile(uri: vscode.Uri): boolean {
  return uri.scheme === 'file' && /\.(md|markdown)$/i.test(uri.path);
}

type AnyFunction = (this: unknown, ...args: unknown[]) => unknown;

/** The `vscode` object that the Claude Code extension uses. The extension host creates one per extension and picks it by the path of the caller. */
function claudeApi(): typeof vscode | undefined {
  const extension = vscode.extensions.getExtension(CLAUDE_EXTENSION);
  if (!extension) return undefined;
  const api = createRequire(path.join(extension.extensionPath, 'package.json'))('vscode') as typeof vscode;
  return api === vscode ? undefined : api;
}

/** Puts `wrap(original)` in place of a function. The result puts the original back. */
function replace(target: object, key: string, wrap: (original: AnyFunction) => AnyFunction): () => void {
  const before = Object.getOwnPropertyDescriptor(target, key);
  if (typeof before?.value !== 'function' || !before.writable || !before.configurable) throw new Error(`${key} cannot be replaced`);
  const value = wrap(before.value as AnyFunction);
  Object.defineProperty(target, key, { ...before, value });
  return () => {
    // Another extension may have replaced it since. Ours only passes the calls on by then.
    if (Object.getOwnPropertyDescriptor(target, key)?.value === value) Object.defineProperty(target, key, before);
  };
}

/** Stands in for the text editor that Claude Code expects. It selects the lines of the link in it. */
function standIn(document: vscode.TextDocument, onSelect: (selection: vscode.Selection) => void): vscode.TextEditor {
  let selection = new vscode.Selection(0, 0, 0, 0);
  const select = (value: vscode.Selection) => {
    selection = value;
    onSelect(value);
  };
  return {
    document,
    options: {},
    viewColumn: undefined,
    visibleRanges: [],
    get selection() { return selection; },
    set selection(value) { select(value); },
    get selections() { return [selection]; },
    set selections(value) { select(value[0]); },
    edit: () => Promise.resolve(false),
    insertSnippet: () => Promise.resolve(false),
    setDecorations: () => {},
    revealRange: () => {},
    show: () => {},
    hide: () => {},
  };
}

/**
 * Hands the Markdown links of the Claude Code chats to `onLink` before a text editor opens. `selection` is missing if the link has no line.
 * No API offers this, so it replaces two functions in the `vscode` object of that extension. Returns undefined if that is not possible.
 */
export function catchChatLinks(onLink: (document: vscode.TextDocument, selection?: vscode.Selection) => void): vscode.Disposable | undefined {
  let active = true;
  let latest = 0;
  const undo: (() => void)[] = [];
  const dispose = () => {
    active = false;
    for (const f of undo) f();
  };

  /** Links open a preview tab and do not pass a selection. Everything else that Claude Code opens is left alone. */
  const isLink = (uri: unknown, options: unknown): uri is vscode.Uri => {
    const { preview, selection } = (options ?? {}) as vscode.TextDocumentShowOptions;
    return active && uri instanceof vscode.Uri && isMarkdownFile(uri) && preview !== false && selection === undefined;
  };
  const open = async (uri: vscode.Uri): Promise<vscode.TextEditor> => {
    const id = ++latest;
    const document = await vscode.workspace.openTextDocument(uri);
    let selected: vscode.Selection | undefined;
    let reported = false;
    const report = () => {
      reported = true;
      if (active && id === latest) onLink(document, selected);
    };
    // Claude Code selects the lines right after it gets the editor, so report both at once.
    setTimeout(report, 0);
    return standIn(document, (selection) => {
      selected = selection;
      if (reported) report();
    });
  };

  try {
    const api = claudeApi();
    if (!api) return undefined;
    undo.push(
      replace(api.window, 'showTextDocument', (original) => function (...args) {
        // If the file cannot be read, Claude Code handles the error as usual.
        return isLink(args[0], args[1]) ? open(args[0]) : original.apply(this, args);
      }),
    );
    undo.push(
      replace(api.commands, 'executeCommand', (original) => function (...args) {
        if (args[0] !== 'vscode.open' || !isLink(args[1], args[2])) return original.apply(this, args);
        return open(args[1]).then(() => undefined, () => original.apply(this, args));
      }),
    );
    return new vscode.Disposable(dispose);
  } catch (error) {
    dispose();
    console.warn('Bokuchi: could not catch the links of Claude Code', error);
    return undefined;
  }
}
