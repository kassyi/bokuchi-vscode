/**
 * All imports from upstream (../../src) go through this file.
 * An upstream update should only be able to break this file, parseMarkdown.ts and shims/.
 */
import '../../src/styles/variables.css';
import '../../src/styles/base.css';
import '../../src/styles/markdown.css';
import '../../src/styles/syntax.css';

export { default as Preview } from '../../src/components/Preview';
export { default as i18n } from '../../src/i18n';
export { applyThemeToDocument, getThemeByName, isDarkTheme } from '../../src/themes';
export { DEFAULT_PREVIEW_SETTINGS, DEFAULT_RENDERING_SETTINGS } from '../../src/types/settings';
export type { PreviewDirection, PreviewSettings, RenderingSettings } from '../../src/types/settings';
