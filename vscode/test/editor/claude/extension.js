/* eslint-disable */
const vscode = require('vscode');

/** Returns the error of a link that could not be opened. */
exports.activate = () => ({
  async openLink(uri, { start, end, pinned } = {}) {
    const options = { viewColumn: vscode.ViewColumn.Active, ...(pinned && { preview: false }) };
    try {
      if (!start && !pinned) {
        await vscode.commands.executeCommand('vscode.open', uri, options);
        return;
      }
      const editor = await vscode.window.showTextDocument(uri, options);
      if (!start) return;
      const range = end ? new vscode.Range(start - 1, 0, end, 0) : new vscode.Range(start - 1, 0, start - 1, 0);
      editor.selection = new vscode.Selection(range.start, range.end);
      editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    } catch (error) {
      return String(error);
    }
  },
});
