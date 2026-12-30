# Bokuchi Preview

An unofficial extension that shows the [Bokuchi](https://github.com/Bokuchi-Editor/bokuchi) Markdown preview in a VS Code or Antigravity tab. It supports KaTeX, Mermaid, PlantUML and GitHub Alerts.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/reveal-table-row-dark.png">
  <img alt="Preview highlighting a table row" src="docs/images/reveal-table-row.png">
</picture>

## Installation

The extension is not on the Marketplace, so build it from source. You need Git and Node.js 22.18 or later.

```sh
git clone https://github.com/kassyi/bokuchi-vscode
cd bokuchi-vscode
npm ci
npm --prefix vscode ci
npm --prefix vscode run build
npm --prefix vscode run package
code --install-extension dist/bokuchi-vscode.vsix
```

For Antigravity, use `antigravity-ide` instead of `code` in the last line. Then reload the window.

## Usage

1. Open a Markdown file and press the book icon at the top right. Bokuchi opens to the left of the text editor, in the same window. Hold Alt while clicking to open it in the same place, and press the book icon again to go back to the text editor.
2. Leave it open, and it follows the Markdown file shown in the text editor. Scrolling either side scrolls the other. To turn this off, use `bokuchi.scrollPreviewWithEditor` and `bokuchi.scrollEditorWithPreview`.
3. Click a link such as `a.md:50`, and Bokuchi also jumps to line 50 and highlights it. A link to a range such as `a.md:50-60` highlights all of its lines.

### Reading window

When many Claude Code chats are open side by side, a file opened from a chat ends up in a column too narrow to read. Run **Bokuchi: Open Reading Window** from the Command Palette, then widen the new window or move it to another screen. While it is open, a Markdown file that opens among the chats moves there. To keep a file open among the chats, double-click it in the Explorer. Close the window to turn this off.

The file still appears among the chats for a moment. To avoid that, turn on `bokuchi.catchChatLinks` (experimental, off by default). Links in the chats then go straight to the reading window, and files opened in any other way stay where they are. It changes functions of the Claude Code extension while it runs, so an update of that extension can break it. If links open among the chats and stay there, turn it off.

Edit in the text editor. Editing in the preview, Marp and export are not supported yet.

The preview follows the light or dark theme of VS Code. The gear icon at the top right of the preview opens the settings (`bokuchi.*`). In the reading window, they open next to the preview.

## Development

```sh
npm ci                # in the repository root
cd vscode
npm ci
npm run build         # writes to dist/vscode/
npm run test:unit
npm run test:webview  # contract tests in a browser
npm run package       # creates dist/bokuchi-vscode.vsix
npm run test:editor   # launches the real editors (run package first)
```

To bring in upstream updates, run this in the repository root:

```sh
npm --prefix vscode run update
```

It moves `main` and installs the extension only when the merge, build and tests all pass. It never pushes.

See [DESIGN.md](https://github.com/kassyi/bokuchi-vscode/blob/main/vscode/DESIGN.md) for the design.
