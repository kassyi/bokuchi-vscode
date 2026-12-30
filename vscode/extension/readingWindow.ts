import * as vscode from 'vscode';
import { catchChatLinks, isMarkdownFile } from './chatLinks';
import { isRequested } from './revealTarget';

/** Webview type of the Claude Code chat tabs. VS Code adds a prefix to it. */
const CHAT_VIEW_TYPE = 'claudeVSCodePanel';
/** A link opens the file first and selects the line afterwards. Without a line nothing follows, so stop waiting after this time. */
const SELECTION_DELAY_MS = 250;
/** How long a line that comes after that still counts. The first link after a start can be this slow. */
const LATE_SELECTION_MS = 3000;

/** How long a column counts as new. A link that opens beside a chat creates the column just before the tab. */
const NEW_COLUMN_MS = 1500;

const EMPTY_SCHEME = 'bokuchi-empty';
/** Shown until the first file is opened. */
export const EMPTY_URI = vscode.Uri.from({ scheme: EMPTY_SCHEME, path: '/Bokuchi.md' });

export function registerEmptyDocument(): vscode.Disposable {
  return vscode.workspace.registerTextDocumentContentProvider(EMPTY_SCHEME, {
    provideTextDocumentContent: () => vscode.l10n.t('Markdown files opened from a chat are shown here.'),
  });
}

function isChat(tab: vscode.Tab): boolean {
  return tab.input instanceof vscode.TabInputWebview && tab.input.viewType.includes(CHAT_VIEW_TYPE);
}

function markdownUri(tab: vscode.Tab): vscode.Uri | undefined {
  const uri = tab.input instanceof vscode.TabInputText ? tab.input.uri : undefined;
  return uri && isMarkdownFile(uri) ? uri : undefined;
}

/**
 * Links in a chat open preview tabs. A double click in the Explorer, or "Keep Open", makes a normal tab, which the user wants to keep.
 * Without preview tabs the two look the same, so every tab counts as opened by a link.
 */
function isKeptOpen(tab: vscode.Tab): boolean {
  return !tab.isPreview && vscode.workspace.getConfiguration('workbench.editor').get('enablePreview', true);
}

function isVisible(document: vscode.TextDocument): boolean {
  return vscode.window.visibleTextEditors.some((editor) => editor.document === document);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Opens a floating window and returns the column of its group. */
export async function openFloatingWindow(): Promise<vscode.ViewColumn> {
  const { tabGroups } = vscode.window;
  const before = tabGroups.all.length;
  await vscode.commands.executeCommand('workbench.action.newEmptyEditorWindow');
  for (const end = Date.now() + 3000; tabGroups.all.length <= before && Date.now() < end; ) {
    await sleep(20);
  }
  // The newest window has the last column. Do not use the active group: the focus may have moved on by now.
  const last = [...tabGroups.all].sort((a, b) => a.viewColumn - b.viewColumn).at(-1);
  if (tabGroups.all.length <= before || !last || last.tabs.length > 0) throw new Error('The window did not open');
  return last.viewColumn;
}

/**
 * Whether a file in this group should move to the reading window. It should if the group is the reading window itself,
 * has a chat, or was just split off next to one of these. Without a chat, column 1 is where files open normally.
 */
function shouldMove(group: vscode.TabGroup, readingColumn: vscode.ViewColumn | undefined, isNew: boolean): boolean {
  if (group.viewColumn === readingColumn || group.tabs.some(isChat)) return true;
  if (!isNew || group.viewColumn === 1 || group.tabs.length !== 1) return false;
  return vscode.window.tabGroups.all.some((g) => Math.abs(g.viewColumn - group.viewColumn) === 1 && (g.viewColumn === readingColumn || g.tabs.some(isChat)));
}

/** Moves Markdown files that were opened among the chats to the reading window. */
export class ReadingWindow implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private watcher: vscode.Disposable | undefined;
  private disposed = false;
  /** Source opened on purpose, which must stay. */
  private kept: string | undefined;
  /** Number of files opened so far. Only the last one may change the preview. */
  private opens = 0;
  /** When each column was last created. */
  private readonly created = new Map<vscode.ViewColumn, number>();
  /** Set while the links of the chats come here directly. No tab needs to be moved then. */
  private links: vscode.Disposable | undefined;

  constructor(
    private readonly panel: vscode.WebviewPanel,
    /**
     * `link` is the text editor that a link has just opened. It is not passed when the file only follows or reloads.
     * `reported` tells that an event has already reported its line to the preview.
     */
    private readonly show: (document: vscode.TextDocument, link?: vscode.TextEditor, reported?: boolean) => void,
    /** Editors whose cursor is moved by us, so the preview must not follow it. */
    private readonly parked: WeakSet<vscode.TextEditor>,
    /** Runs the closing of tabs, during which the preview must not follow the active editor. */
    private readonly whileClosing: (close: () => Thenable<unknown>) => Promise<void>,
    /** Shows a link that was caught before a text editor opened. */
    private readonly showLink: (document: vscode.TextDocument, selection?: vscode.Selection) => void,
    /** Changes when the preview moves to another place. */
    private readonly moves: () => number,
  ) {
    this.disposables.push(
      vscode.window.tabGroups.onDidChangeTabs(({ opened }) => {
        for (const tab of opened) {
          const uri = markdownUri(tab);
          if (uri) void this.onOpened(uri, tab.group.viewColumn);
        }
      }),
      vscode.window.tabGroups.onDidChangeTabGroups(({ opened }) => {
        for (const group of opened) this.created.set(group.viewColumn, Date.now());
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('bokuchi.catchChatLinks')) this.updateLinks();
      }),
      // Claude Code may be installed or updated later.
      vscode.extensions.onDidChange(() => this.updateLinks()),
    );
    this.updateLinks();
  }

  private updateLinks(): void {
    this.links?.dispose();
    this.links = vscode.workspace.getConfiguration('bokuchi').get('catchChatLinks', false) ? catchChatLinks(this.showLink) : undefined;
  }

  keepNext(uri: vscode.Uri): void {
    this.kept = uri.toString();
  }

  /** The tab of the file is closed, so nothing else would notice that an agent changed the file. */
  watch(uri: vscode.Uri): void {
    this.watcher?.dispose();
    this.watcher = undefined;
    if (uri.scheme !== 'file') return;
    const name = uri.path.split('/').pop()!.replace(/[[\]{}*?]/g, '[$&]');
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.joinPath(uri, '..'), name));
    let timer: NodeJS.Timeout | undefined;
    const reload = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Returns the loaded document, or reads the file again if VS Code has unloaded it.
        vscode.workspace.openTextDocument(uri).then(
          (document) => {
            if (!this.disposed && this.watcher === current) this.show(document);
          },
          () => {},
        );
      }, 150);
    };
    const current = vscode.Disposable.from(watcher, watcher.onDidChange(reload), watcher.onDidCreate(reload), {
      dispose: () => clearTimeout(timer),
    });
    this.watcher = current;
  }

  private async onOpened(uri: vscode.Uri, column: vscode.ViewColumn): Promise<void> {
    const key = uri.toString();
    if (this.kept === key) {
      this.kept = undefined;
      return;
    }
    const id = ++this.opens;
    const isLast = () => id === this.opens;
    const openedAt = Date.now();
    let isNew = false;
    // Tab objects are replaced when the layout changes, so look them up again each time.
    const misplaced = () => {
      if (this.links) return [];
      const copies = vscode.window.tabGroups.all
        .filter((group) => shouldMove(group, this.panel.viewColumn, isNew))
        .flatMap((group) => group.tabs)
        .filter((tab) => markdownUri(tab)?.toString() === key && !tab.isDirty && !tab.isPinned && !isKeptOpen(tab));
      // Leave a copy that was open in another column. The columns may have been renumbered, so a single copy is always ours.
      return copies.length > 1 ? copies.filter((tab) => tab.group.viewColumn === column) : copies;
    };
    const misplacedEditors = () => {
      const columns = new Set(misplaced().map((tab) => tab.group.viewColumn));
      return vscode.window.visibleTextEditors.filter((e) => e.document.uri.toString() === key && e.viewColumn !== undefined && columns.has(e.viewColumn));
    };
    let listener: vscode.Disposable | undefined;
    let reported = false;
    let editors: vscode.TextEditor[] = [];
    let closed = false;
    const selected = new Promise<void>((resolve) => {
      listener = vscode.window.onDidChangeTextEditorSelection(({ textEditor, kind }) => {
        const requested = kind === vscode.TextEditorSelectionChangeKind.Command && !this.parked.has(textEditor);
        if (!requested || textEditor.document.uri.toString() !== key) return;
        reported = true;
        resolve();
      });
    });
    try {
      const document = await vscode.workspace.openTextDocument(uri);
      if (this.disposed) return;
      // The event for the new column may arrive after the one for the tab.
      isNew = openedAt - (this.created.get(column) ?? 0) < NEW_COLUMN_MS;
      const stays = misplaced().length === 0;
      if (!stays && isLast()) this.show(document);
      // The first file can take long to appear, and the line is selected only after that.
      for (const end = Date.now() + 2000; !isVisible(document) && Date.now() < end; ) await sleep(20);
      await Promise.race([selected, sleep(SELECTION_DELAY_MS)]);
      if (this.disposed) return;
      if (stays) {
        if (!isLast()) return;
        // Follow it too: the focus does not always move to another window. A new tab becomes active only after the event.
        if (vscode.window.tabGroups.all.some(({ activeTab }) => activeTab && markdownUri(activeTab)?.toString() === key)) this.show(document);
        return;
      }
      editors = misplacedEditors();
      const hasLine = editors.some((editor) => isRequested(editor.selection));
      for (const editor of editors) {
        if (isLast()) this.show(editor.document, editor, reported);
        // VS Code restores the cursor the next time. If it were already on the requested line, no event would report the link.
        this.parked.add(editor);
        editor.selection = new vscode.Selection(0, 0, 0, 0);
      }
      const tabs = misplaced();
      // The second click of a double click may have come in the meantime.
      if (tabs.length === 0) return;
      // Close the tabs last. Bringing the preview to the front afterwards could cover a file that the next link has just opened.
      this.panel.reveal(this.panel.viewColumn);
      const moves = this.moves();
      await this.whileClosing(async () => {
        closed = await vscode.window.tabGroups.close(tabs, true);
      });
      if (closed && !hasLine) await this.showLate(uri, editors, () => isLast() && !this.disposed && this.moves() === moves);
    } catch (error) {
      console.error('Bokuchi: could not move the file to the reading window', error);
    } finally {
      listener?.dispose();
      // If a tab could not be closed, follow its links again.
      if (!closed) for (const editor of editors) this.parked.delete(editor);
    }
  }

  /**
   * A line can be selected after the tab was closed. No event reports it, but it is set on the object of the text editor.
   * Only for closed text editors: in an open one, the user may have moved the cursor.
   */
  private async showLate(uri: vscode.Uri, closed: vscode.TextEditor[], isCurrent: () => boolean): Promise<void> {
    for (const end = Date.now() + LATE_SELECTION_MS; isCurrent() && Date.now() < end; await sleep(20)) {
      const link = closed.find((editor) => isRequested(editor.selection));
      if (!link) continue;
      // The preview may have loaded the file again since the tab was closed.
      const document = await vscode.workspace.openTextDocument(uri);
      if (isCurrent()) this.show(document, link);
      return;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.links?.dispose();
    this.watcher?.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
