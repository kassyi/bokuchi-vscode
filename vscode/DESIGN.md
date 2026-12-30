# Bokuchi for VS Code: Design

[日本語](DESIGN.ja.md)

This extension runs the Bokuchi preview inside a VS Code or Antigravity tab.

Three decisions shape the design:

1. **Do not change upstream files.** Only new files may be added. CI and the update command check this (`.gitignore` is the one exception).
2. **Use only the preview.** Editing, saving and undo stay with VS Code.
3. **Work like the built-in Markdown preview.** A button at the top right of the text editor opens it, and it then follows the text editor.

## 1. Overview

```mermaid
flowchart LR
  LINK["path:line link"] -->|VS Code opens it| TEXT
  subgraph IDE["VS Code / Antigravity"]
    TEXT["Text editor<br/>edit, save, undo"]
    PANEL["vscode/extension<br/>previewPanel"]
    subgraph TAB["Bokuchi tab (webview)"]
      MAIN["vscode/webview<br/>shims, line numbers, highlight"]
      PREVIEW["Preview.tsx from src/<br/>used unmodified"]
    end
  end
  TEXT -->|content, current file, line| PANEL
  PANEL -->|postMessage| MAIN
  MAIN -->|mounts| PREVIEW
```

`App.tsx`, Monaco Editor and the tab bar are not used.

## 2. Connecting to Upstream

`src/` is never edited. The build replaces two things instead.

```mermaid
flowchart LR
  UP["src/<br/>unmodified"] --> VITE{"Vite build"}
  SHIM["shims/<br/>stand-ins for @tauri-apps/*"] -->|replacement 1| VITE
  WRAP["webview/parseMarkdown.ts<br/>wrapper that adds line numbers"] -->|replacement 2| VITE
  VITE -->|success| OUT["dist/vscode/"]
  VITE -->|replaced file is gone| ERR["build error"]
```

| Tauri call | Replacement in VS Code |
| :--- | :--- |
| Variable expansion, `process_markdown` | The same logic in TypeScript |
| Reading images, `readFile` | `workspace.fs`, limited to the workspace and the document's folder. The wrapper first rewrites paths that upstream cannot resolve, such as `a.svg?v=1`, `/img/a.png` and `C:/docs/a.png` |
| External links, `openUrl` | `env.openExternal` |
| Clipboard | `env.clipboard` |

Any other call throws.

## 3. Following `path:line`

VS Code moves to the line, and Bokuchi follows the result.

```mermaid
sequenceDiagram
  actor User
  participant Text as Text editor
  participant P as previewPanel
  participant B as Bokuchi tab
  User->>Text: open a.md
  User->>P: press the button at the top right
  P->>B: open to the left with the content and cursor line
  User->>Text: click b.md:80
  Text->>P: b.md became active
  P->>B: content of b.md
  Text->>P: selection event (line 80)
  P->>B: reveal line 80
  B->>B: wait for rendering, scroll and highlight
```

The `kind` of the selection event decides what to follow.

| `kind` | Typical source | Action |
| :--- | :--- | :--- |
| `Command` | Links, Quick Open, search results | Scroll and highlight |
| `undefined` | Restored cursor position | Scroll only |
| `Keyboard` / `Mouse` | Normal editing and clicks | Nothing |

- Only one Bokuchi tab is open at a time. It is restored when the window reloads.
- The button always opens it in a new group left of the text editor, in the same window. If Bokuchi is open in another place or in a floating window, it moves there.
- The API does not tell which window a group is in. When there are several windows, the button therefore always creates the tab again.
- `newGroupLeft` and `lockEditorGroup` act on the main window while no window has the focus. The button therefore passes its own group to `splitEditorLeft`, and an empty document behind the preview tells which group to lock. Both arguments are undocumented, and the editor tests cover them.
- The group is locked, so links and files opened while the preview has focus do not cover it. An extension that explicitly opens a file in the first column still can.
- It follows Markdown with the `file:` or `untitled:` scheme only, so the base side of a diff is ignored.
- For 3 seconds after a reveal, it corrects the position while diagrams and images change the layout. Scrolling or any other input stops this.
- If the cursor is already on the line, clicking the same link again fires no selection event, so Bokuchi does not move.

### Scroll sync

The top line of the text editor and of the preview stay the same, in both directions.

- The preview leads from an input in it (wheel, press, key) until the text editor scrolls. Scrolling caused by the sync or by a new layout therefore never goes back to the text editor, and the webview needs no timer.
- The text editor does not tell who scrolled it. For 200 ms after the preview or a link has moved it, its scroll events are ignored (`scrollGate.ts`). That ends early, 50 ms after the last request, once the text editor has reached the requested line. Outside that time, every event is sent at once, and the preview applies only the newest one in the next frame.
- `scrollMap.ts` interpolates between the tops and bottoms of the blocks, the rows of tables and the lines of code. Positions are measured again only after the layout has changed.
- While the text editor leads, the line stays at the top when an edit, a diagram or an image changes the layout.
- A link still shows its line with some space above it. The two sides line up again with the next scroll.
- A file that becomes active opens where the text editor shows it, not at its cursor.
- `bokuchi.scrollPreviewWithEditor` and `bokuchi.scrollEditorWithPreview` turn off one direction each.

### Reading window

`Bokuchi: Open Reading Window` puts the preview in a floating window of its own. `readingWindow.ts` watches for Markdown tabs that open in one of these places, shows the file in the preview and closes the tab:

- a group that has a Claude Code chat
- the group of the preview
- a new group with only that file, next to one of the above. A column that was already there does not count

- The tab closes as soon as the link has selected its line. A link without a line sends nothing more, so its tab closes 250 ms after the text editor has appeared. Files with unsaved changes and pinned tabs are never closed.
- A line can also come after the tab has closed, most often for the first link after a start. No event reports it, but the selection is still set on the `TextEditor` object, so Bokuchi reads it from there for 3 seconds. It stops when the preview moves to another place, and it ignores text editors that stayed open.
- Before the tab closes, the cursor goes back to line 1. VS Code restores it the next time, and a link to the line where it already is would fire no selection event.
- Column 1 is always in the main window. Unless it has a chat, files there stay, and the preview only follows them.
- With the tab closed, no document event reports a change, so a file watcher loads the file again.
- After the window is created, moving files does not depend on the active group. In tests with several windows, the focus often did not follow to another window, while the column of the preview was always right.
- The gear icon opens the settings next to the preview with the undocumented argument `openToSide`. That means next to the active group, so Bokuchi first waits up to 1 second for the preview to get the focus.
- Only preview tabs are moved. Links in a chat open preview tabs; a double click in the Explorer makes a normal tab, which stays. A single click in the Explorer looks the same as a link. When `workbench.editor.enablePreview` is off, every tab is moved.
- With `bokuchi.catchChatLinks`, no tab opens at all. `chatLinks.ts` replaces `showTextDocument` and `executeCommand` in the `vscode` object that the extension host created for Claude Code. Claude Code gets a stand-in for the text editor and selects the lines of the link in it. No tab is moved in this mode, because a tab among the chats was then not opened by a link. If the functions cannot be replaced, tabs are moved as before. If Claude Code opens links in some other way after an update, this cannot be detected, which is why the setting is off by default. Checked with Claude Code 2.1.358. The idea comes from [VS Code Bridge for Claude Code](https://github.com/Klaster1/vscode-bridge-for-claude-code).
- The API does not tell which window a group is in. A Markdown file moved to a floating window of its own can therefore count as "next to a chat" and move to the reading window.

## 4. Mapping Lines to the Preview

Bokuchi replaces variables and math before rendering, which shifts the lines. The wrapper computes the original line and adds it to the HTML.

```mermaid
flowchart LR
  RAW["Original Markdown<br/>line 50: ## Settings"] --> PRE["Preprocessing<br/>variables, math"]
  PRE --> SHIFT["Lines shift<br/>line 54: ## Settings"]
  RAW --> MAP["lineMap<br/>built from a diff<br/>54 → 50"]
  SHIFT --> MAP
  SHIFT --> PARSE["parseMarkdown from src/"]
  MAP --> ATTR["Wrapper adds attributes"]
  PARSE --> ATTR
  ATTR --> HTML["h2 tagged with<br/>original line 50"]
```

- The map is anchored on lines that occur exactly once on both sides. Lines changed only in part are matched by their common prefix and suffix.
- Math is not left to the diff. `mathLines.ts` repeats the replacement and counts the lines that each expression took.
- The wrapper reproduces the order in which marked renders blocks and compares them one by one. After a mismatch, it adds no more line numbers.
- Some lines have no number: `:::shake`, raw HTML and the first line of a GitHub Alert. Revealing one goes to the block before it.
- In code blocks and tables, only the matching lines are highlighted. A range can span several blocks.

### `path:line` links inside the preview (not implemented)

Clicking a link whose target is a file and line 42 would open that line in VS Code. Upstream ignores relative links, so a parent element has to handle the click first. The sanitizer removes the `href` of links without a folder, such as `foo.ts:42`, so the target has to be moved to a `data-*` attribute beforehand.

## 5. Syncing the Content

```mermaid
sequenceDiagram
  participant AI as Claude Code or another editor
  participant D as TextDocument
  participant P as previewPanel
  participant B as Bokuchi tab
  AI->>D: change the file
  D->>P: change event
  Note over P: batch for 150 ms
  P->>B: content
  B->>B: render again
```

The content is synced in one direction only. Editing checkboxes and tables in the preview is not implemented, so those controls are disabled. An implementation should apply only the changed range with `WorkspaceEdit` and keep the line endings.

The CSP allows scripts only from the extension's own files. `style-src` needs `'unsafe-inline'`. Marp is disabled because its inline scripts are blocked.

The extension writes the theme into `data-theme` of the initial HTML (`shared/html.ts`), so that no white background shows before the script of the webview runs. The webview leaves it alone until it has the settings.

## 6. Keeping Up with Upstream

```sh
npm --prefix vscode run update
```

```mermaid
flowchart LR
  U["upstream/main"] -->|merge| W["temporary worktree"]
  W --> C1{"scope check<br/>build"}
  C1 -->|pass| C2{"unit tests<br/>contract tests<br/>editor tests"}
  C2 -->|pass| M["move main"]
  M --> I["install into<br/>both editors"]
  C1 -->|fail| NG["leave main alone<br/>keep the worktree and stop"]
  C2 -->|fail| NG
```

- It never pushes. `--no-install` skips the installation and `--skip-editor` skips the editor tests.
- **Contract tests** render every kind of block in a browser with the production CSP. They check diagrams, math, line numbers, revealing every line, and that there are no CSP violations.
- **Editor tests** check the behavior of section 3 in the real VS Code and Antigravity.
- **CI** runs on pushes and pull requests. Once a week it also runs with upstream merged in (the result is not pushed).
- If `src/` ever has to change, send a pull request upstream. The first candidate is an option for `parseMarkdown` to output line numbers.

## 7. Migrating from `bokuchi-markdown-opener`

`bokuchi-markdown-opener` captures `.md` text tabs and hands them to the external app, so the two cannot be used together. Uninstall it, and remove `"*.md": "bokuchiOpener.markdown"` from `workbench.editorAssociations` if it is there. Keep the Antigravity-specific entries such as `implementation_plan.md`.

## 8. Roadmap

Steps 1 and 2 are done.

```mermaid
flowchart LR
  S1["1. Display<br/>rendering, sync, images, CI"] --> S2["2. Line jumps<br/>follow, highlight<br/>update command"]
  S2 --> S3["3. Editing and links<br/>checkboxes, tables<br/>outline"]
  S3 --> S4["4. More features<br/>Marp, HTML export"]
```

## Appendix A. Files

```text
vscode/
  package.json            extension manifest
  package.nls*.json       manifest texts (English, Japanese)
  l10n/                   message texts (Japanese)
  vite.config.mts         webview build and replacements
  vite.extension.config.mts
  extension/              extension host side
    extension.ts          commands, restoring after a reload
    previewPanel.ts       following the text editor
    readingWindow.ts      moving files from the chats to their own window
    chatLinks.ts          catching the links of the chats
    revealTarget.ts       lines covered by a selection
    scrollGate.ts         telling scrolls of the user from our own
    imagePath.ts          image path validation
  webview/                webview side
    main.tsx              mounts Preview.tsx
    upstream.ts           all imports from src/
    parseMarkdown.ts      wrapper that adds line numbers
    lineMap.ts            line map
    mathLines.ts          lines that math took up
    imageSrc.ts           local image paths
    reveal.ts             jumping to a line and highlighting it
    scrollSync.ts         scroll sync
    scrollMap.ts          lines to heights and back
    vsCodeTheme.ts        light or dark theme of the editor
    variables.ts          variable expansion
    shims/                stand-ins for @tauri-apps/*
  shared/                 postMessage types, CSP, initial HTML, choice of the theme
  scripts/                update, package, scope check
  test/                   unit / webview (contract tests) / editor
.github/workflows/vscode-extension.yml
```

## Appendix B. Test Results

2026-12-30, based on `ef5c9c1`, VS Code 1.151.1 and Antigravity IDE 1.107.0.

| Check | Result |
| :--- | :--- |
| Unit tests | 151 passed |
| Contract tests | All 34 lines and the ranges between them revealed, no CSP violations |
| Editor tests | 76 of 76 passed in both editors |
| Scroll sync with 8,000 blocks | The preview moved within 34 ms (two frames) |
| Links clicked in the real Claude Code chat (2.1.358), `bokuchi.catchChatLinks` on | Passed in both editors |
| Three upstream versions from August to October (prototype) | Built. Only task list items lost their line numbers |

Not tested:

- Real clicks in the Claude Code chat with the normal preview (the same sequence of API calls was used instead)
- Restoring the reading window after a reload
- Terminal links and search results
- Remote SSH / WSL

### Rejected alternatives

Opening `.md` directly in Bokuchi as a custom editor was rejected because VS Code does not pass the line number to custom editors. Switching over from the text editor automatically was prototyped, but the text editor flashes first.
