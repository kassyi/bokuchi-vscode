# Bokuchi Preview for VS Code

An unofficial fork of [Bokuchi](https://github.com/Bokuchi-Editor/bokuchi) that shows its Markdown preview in a VS Code or Antigravity tab. It supports KaTeX, Mermaid, PlantUML and GitHub Alerts.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../vscode/docs/images/reveal-table-row-dark.png">
  <img alt="Preview highlighting a table row" src="../vscode/docs/images/reveal-table-row.png">
</picture>

- **Opens next to your text:** The book icon at the top right of a Markdown file opens the preview to the left of the text editor, in the same window.
- **Follows links to a line:** Opening `a.md:50` also scrolls the preview to line 50 and highlights it. A link to a range such as `a.md:50-60` highlights all of its lines.
- **Has a reading window:** With many Claude Code chats side by side, Markdown files opened from a chat can go to a window of their own. See [Reading window](../vscode/README.md#reading-window).
- **Follows your theme:** The preview uses the light or dark theme of VS Code.

Editing in the preview, Marp and export are not supported yet.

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

## More

- [Extension README](../vscode/README.md): usage, settings and development
- [Design](../vscode/DESIGN.md) ([日本語](../vscode/DESIGN.ja.md))
- [README of the desktop app](../README.md), unchanged from upstream

The desktop app is developed in the [upstream repository](https://github.com/Bokuchi-Editor/bokuchi). This fork does not change its code.

## License

[MIT](../LICENSE)
