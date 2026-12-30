/** Messages between the extension host and the webview. */

export interface PreviewSettingsMessage {
  theme: string;
  zoom: number;
  fontFamily: string;
  tableLayout: 'equal' | 'auto-wrap' | 'auto-scroll';
  enableKatex: boolean;
  enableMermaid: boolean;
  enablePlantUml: boolean;
  enableEmoji: boolean;
  variables: Record<string, string>;
  /** Display language of VS Code (`ja`, `zh-cn`, ...). */
  language: string;
  /** Translated label of the settings button. */
  settingsLabel: string;
}

/** Lines to reveal. 0-based, and `end` is inclusive. */
export interface RevealTarget {
  start: number;
  end: number;
  /** True for a path:line jump, false when only following a restored cursor position. */
  highlight: boolean;
}

export type ToWebview =
  | { type: 'document'; uri: string; path: string; content: string; reveal?: RevealTarget }
  | { type: 'settings'; settings: PreviewSettingsMessage }
  | { type: 'reveal'; uri: string; reveal: RevealTarget }
  /** The text editor scrolled. `line` is its top line (0-based). The fraction is the part of a wrapped line that is scrolled away. */
  | { type: 'scroll'; uri: string; line: number }
  | { type: 'response'; id: number; ok: true; value?: unknown }
  | { type: 'response'; id: number; ok: false; error: string };

export type HostRequest =
  /** `rooted` means that the path did not start from the folder of the document. */
  | { method: 'readImage'; path: string; rooted: boolean }
  | { method: 'openExternal'; url: string }
  | { method: 'writeClipboard'; text: string }
  | { method: 'openSettings' };

export type ToHost =
  | { type: 'ready' }
  /** A reveal finished. `line` is the first line of the block that was revealed (0-based). `loadedImages` is for the tests. */
  | { type: 'revealed'; uri: string; line: number; loadedImages: number }
  /** The user scrolled the preview. `line` is the line at its top, as in `scroll`. */
  | { type: 'scrolled'; uri: string; line: number }
  | { type: 'request'; id: number; request: HostRequest };
