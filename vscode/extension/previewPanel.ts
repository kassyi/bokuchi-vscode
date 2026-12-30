import * as vscode from 'vscode';
import type { HostRequest, PreviewSettingsMessage, RevealTarget, ToHost, ToWebview } from '../shared/protocol';
import { resolveTheme } from '../shared/theme';
import { buildHtml } from './html';
import { resolveAllowedImage } from './imagePath';
import { targetOf } from './revealTarget';
import { ScrollGate } from './scrollGate';

export const VIEW_TYPE = 'bokuchi.preview';
const UPDATE_DELAY_MS = 150;
/** How long a line requested in another file stays valid. */
const EARLY_MS = 3000;

export function isMarkdown(document: vscode.TextDocument): boolean {
  // Do not follow read-only documents such as git:.
  return document.languageId === 'markdown' && (document.uri.scheme === 'file' || document.uri.scheme === 'untitled');
}

function readSettings(): PreviewSettingsMessage {
  const c = vscode.workspace.getConfiguration('bokuchi');
  return {
    theme: c.get('theme', 'auto'),
    zoom: c.get('zoom', 1),
    fontFamily: c.get('fontFamily', ''),
    tableLayout: c.get('tableLayout', 'auto-wrap'),
    enableKatex: c.get('enableKatex', true),
    enableMermaid: c.get('enableMermaid', true),
    enablePlantUml: c.get('enablePlantUml', true),
    enableEmoji: c.get('enableEmoji', true),
    variables: c.get('variables', {}),
    language: vscode.env.language,
    settingsLabel: vscode.l10n.t('Open Bokuchi Settings'),
  };
}

/** The theme that the page starts with. The webview takes over once it has the settings. */
function initialTheme(): string {
  const { kind } = vscode.window.activeColorTheme;
  return resolveTheme(readSettings().theme, kind === vscode.ColorThemeKind.Dark || kind === vscode.ColorThemeKind.HighContrast);
}

/** Whether one side follows the scrolling of the other. The built-in preview has settings with the same names. */
function followsScroll(setting: 'scrollPreviewWithEditor' | 'scrollEditorWithPreview'): boolean {
  return vscode.workspace.getConfiguration('bokuchi').get(setting, true);
}

/** The top line of the text editor. The fraction is the part of a wrapped line that is scrolled away. */
function topOf(editor: vscode.TextEditor): number | undefined {
  const start = editor.visibleRanges[0]?.start;
  if (!start || start.line >= editor.document.lineCount) return undefined;
  return start.line + start.character / (editor.document.lineAt(start.line).text.length + 1);
}

/** A preview that follows the text editor. Only one is open at a time. */
export class PreviewPanel {
  private readonly disposables: vscode.Disposable[] = [];
  private ready = false;
  private updateTimer: NodeJS.Timeout | undefined;
  /** Reveal target that arrived before the webview was ready. */
  private pendingReveal: RevealTarget | undefined;
  /** A line that was requested in a file before the preview switched to that file. */
  private early: { uri: string; target: RevealTarget; at: number } | undefined;
  /** Editors whose cursor the extension moved itself. */
  readonly parked = new WeakSet<vscode.TextEditor>();
  /** Until then, another file becomes active only because the extension closed a tab. */
  private ignoreActiveUntil = 0;
  private readonly gate = new ScrollGate();
  onDidChangeUri: ((uri: vscode.Uri) => void) | undefined;
  /** Used by the editor tests. */
  lastRevealed: { uri: string; line: number; loadedImages: number } | undefined;
  /** The last target sent for the current file. */
  lastTarget: RevealTarget | undefined;
  /** Number of times that something other than a reload moved the preview. */
  moves = 0;
  /** Used by the editor tests. Number of highlights sent. */
  highlights = 0;
  /** Used by the editor tests. Number of scroll positions sent to each side. */
  readonly scrolls = { toPreview: 0, toEditor: 0 };

  static async create(
    context: vscode.ExtensionContext,
    panel: vscode.WebviewPanel,
    document: vscode.TextDocument,
    reveal: RevealTarget | undefined,
    onDispose: () => void,
  ): Promise<PreviewPanel> {
    const root = vscode.Uri.joinPath(context.extensionUri, 'webview');
    panel.webview.options = { enableScripts: true, localResourceRoots: [root] };
    const preview = new PreviewPanel(panel, document, reveal, onDispose);
    panel.webview.html = await buildHtml(panel.webview, root, initialTheme());
    return preview;
  }

  private constructor(
    readonly panel: vscode.WebviewPanel,
    private document: vscode.TextDocument,
    reveal: RevealTarget | undefined,
    onDispose: () => void,
  ) {
    this.pendingReveal = reveal;
    this.updateTitle();
    this.disposables.push(
      panel.onDidDispose(() => {
        clearTimeout(this.updateTimer);
        for (const d of this.disposables) d.dispose();
        onDispose();
      }),
      panel.webview.onDidReceiveMessage((message: ToHost) => this.onMessage(message)),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor) this.follow(editor);
      }),
      vscode.window.onDidChangeTextEditorSelection((event) => this.onSelection(event)),
      vscode.window.onDidChangeTextEditorVisibleRanges(({ textEditor }) => this.onEditorScroll(textEditor)),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document === this.document && event.contentChanges.length > 0) this.scheduleUpdate();
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('bokuchi')) this.post({ type: 'settings', settings: readSettings() });
      }),
    );
  }

  get uri(): vscode.Uri {
    return this.document.uri;
  }

  get text(): string {
    return this.document.getText();
  }

  /** Switches the document. For the same document, only applies `reveal`. */
  show(document: vscode.TextDocument, reveal?: RevealTarget): void {
    const { early } = this;
    if (early?.uri === document.uri.toString()) {
      this.early = undefined;
      if (!reveal?.highlight && Date.now() - early.at < EARLY_MS) reveal = early.target;
    }
    if (document !== this.document) {
      const moved = document.uri.toString() !== this.document.uri.toString();
      if (moved || reveal) this.moves++;
      this.document = document;
      this.gate.reset();
      this.updateTitle();
      if (moved) this.lastTarget = undefined;
      if (moved) this.onDidChangeUri?.(document.uri);
      this.sendDocument(reveal);
    } else if (reveal) {
      this.moves++;
      this.sendReveal(reveal);
    }
  }

  /** Runs `close`. The editor behind the closed tab, or in another group, becomes active; the preview must not switch to it. */
  async whileClosing(close: () => Thenable<unknown>): Promise<void> {
    this.ignoreActiveUntil = Infinity;
    try {
      await close();
    } finally {
      // The event arrives shortly after the tab has closed.
      this.ignoreActiveUntil = Date.now() + 300;
    }
  }

  private follow(editor: vscode.TextEditor): void {
    if (Date.now() < this.ignoreActiveUntil) return;
    if (!isMarkdown(editor.document)) return;
    // Do not compare URIs: a file that was closed and opened again has a new document, and the old one gets no more edits.
    if (editor.document === this.document) return;
    // A requested line arrives later as a selection event. Start from the current cursor position.
    this.show(editor.document, targetOf(editor.selection, false));
    // The cursor can be outside the view, so the scroll position decides.
    this.onEditorScroll(editor);
  }

  private onEditorScroll(editor: vscode.TextEditor): void {
    if (editor.document !== this.document || this.parked.has(editor)) return;
    const line = topOf(editor);
    if (line !== undefined && this.gate.accept(line)) this.sendScroll(line);
  }

  /** Moves the preview to where the text editor is now, for example after a reload. */
  private scrollToEditor(preferred = vscode.window.activeTextEditor): void {
    // The file can be open in several groups, each at another line.
    const editor = [preferred, ...vscode.window.visibleTextEditors].find((e) => e?.document === this.document && !this.parked.has(e));
    const line = editor && topOf(editor);
    if (line !== undefined) this.sendScroll(line);
  }

  private sendScroll(line: number): void {
    if (!this.ready || !followsScroll('scrollPreviewWithEditor')) return;
    this.scrolls.toPreview++;
    this.post({ type: 'scroll', uri: this.document.uri.toString(), line });
  }

  private scrollEditors(line: number): void {
    if (!followsScroll('scrollEditorWithPreview')) return;
    const row = Math.min(Math.max(0, Math.floor(line)), this.document.lineCount - 1);
    const character = Math.floor(Math.min(Math.max(0, line - row), 1) * this.document.lineAt(row).text.length);
    const range = this.document.validateRange(new vscode.Range(row, character, row + 1, 0));
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document !== this.document || this.parked.has(editor)) continue;
      this.gate.expect(line);
      this.scrolls.toEditor++;
      editor.revealRange(range, vscode.TextEditorRevealType.AtTop);
    }
  }

  private onSelection(event: vscode.TextEditorSelectionChangeEvent): void {
    if (this.parked.has(event.textEditor)) return;
    const { document } = event.textEditor;
    if (document !== this.document) {
      if (document.uri.toString() !== this.document.uri.toString()) {
        // Across windows, the line can be selected before the preview switches to the file.
        if (event.kind === vscode.TextEditorSelectionChangeKind.Command) {
          this.early = { uri: document.uri.toString(), target: targetOf(event.selections[0], true), at: Date.now() };
        }
        return;
      }
      // The file was opened again, and its line was selected before anything else reported the new document.
      this.show(document);
    }
    switch (event.kind) {
      case vscode.TextEditorSelectionChangeKind.Command:
        // Links, Quick Open, search results and so on.
        this.moves++;
        this.sendReveal(targetOf(event.selections[0], true));
        return;
      case undefined:
        // The previous cursor position was restored.
        this.moves++;
        this.sendReveal(targetOf(event.selections[0], false));
        this.scrollToEditor(event.textEditor);
        return;
      default:
        // Ignore keyboard and mouse moves so the preview does not jump while editing.
        return;
    }
  }

  private updateTitle(): void {
    this.panel.title = `Bokuchi: ${this.document.uri.path.split('/').pop() ?? ''}`;
  }

  private scheduleUpdate(): void {
    clearTimeout(this.updateTimer);
    this.updateTimer = setTimeout(() => this.sendDocument(), UPDATE_DELAY_MS);
  }

  private sendDocument(reveal?: RevealTarget): void {
    clearTimeout(this.updateTimer);
    this.updateTimer = undefined;
    if (!this.ready) {
      this.pendingReveal = reveal ?? this.pendingReveal;
      return;
    }
    const { uri } = this.document;
    this.post({ type: 'document', uri: uri.toString(), path: uri.path, content: this.document.getText(), reveal });
  }

  private sendReveal(reveal: RevealTarget): void {
    if (!this.ready) {
      this.pendingReveal = reveal;
      return;
    }
    // Send pending changes first so that line numbers refer to the same content.
    if (this.updateTimer) this.sendDocument(reveal);
    else this.post({ type: 'reveal', uri: this.document.uri.toString(), reveal });
  }

  private post(message: ToWebview): void {
    if ((message.type === 'document' || message.type === 'reveal') && message.reveal) {
      this.lastTarget = message.reveal;
      if (message.reveal.highlight) {
        this.highlights++;
        // The text editor scrolls to the line as well. The preview already shows it, with some space above.
        this.gate.expect();
      }
    }
    if (this.ready) void this.panel.webview.postMessage(message);
  }

  private onMessage(message: ToHost): void {
    switch (message.type) {
      case 'ready': {
        this.ready = true;
        this.post({ type: 'settings', settings: readSettings() });
        const reveal = this.pendingReveal;
        this.pendingReveal = undefined;
        this.sendDocument(reveal);
        if (!reveal?.highlight) this.scrollToEditor();
        return;
      }
      case 'revealed':
        this.lastRevealed = { uri: message.uri, line: message.line, loadedImages: message.loadedImages };
        return;
      case 'scrolled':
        if (message.uri === this.document.uri.toString()) this.scrollEditors(message.line);
        return;
      case 'request':
        this.handle(message.request).then(
          (value) => this.post({ type: 'response', id: message.id, ok: true, value }),
          (error: unknown) => this.post({ type: 'response', id: message.id, ok: false, error: String(error) }),
        );
        return;
    }
  }

  private async handle(request: HostRequest): Promise<unknown> {
    switch (request.method) {
      case 'readImage': {
        const { uri } = this.document;
        if (uri.scheme !== 'file') throw new Error('Images are not available in unsaved files');
        const roots = [vscode.Uri.joinPath(uri, '..').path];
        const folder = vscode.workspace.getWorkspaceFolder(uri);
        if (folder) roots.push(folder.uri.path);
        // A path such as /img/a.png is absolute, or relative to the workspace folder as on GitHub.
        const candidates = request.rooted ? [request.path, roots.at(-1)! + request.path] : [request.path];
        const allowed = candidates.map((p) => resolveAllowedImage(p, roots, process.platform === 'win32')).find(Boolean);
        if (!allowed) throw new Error(`Image path is not allowed: ${request.path}`);
        // VS Code checks the class name and would send a Buffer as JSON, so copy it to a plain Uint8Array.
        return new Uint8Array(await vscode.workspace.fs.readFile(uri.with({ path: allowed })));
      }
      case 'openExternal': {
        const url = new URL(request.url);
        if (!['http:', 'https:', 'mailto:'].includes(url.protocol)) throw new Error(`URL is not allowed: ${request.url}`);
        // Uri decodes %23 and %26, which changes the address (microsoft/vscode#85930). A string is passed on as it is, but the type does not allow it.
        return vscode.env.openExternal(url.href as unknown as vscode.Uri);
      }
      case 'writeClipboard':
        return vscode.env.clipboard.writeText(request.text);
      case 'openSettings':
        await vscode.commands.executeCommand('bokuchi.openSettings', true);
        return undefined;
      default:
        throw new Error('Unsupported request');
    }
  }
}
