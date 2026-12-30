import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Settings } from '@mui/icons-material';
import { IconButton, Tooltip } from '@mui/material';
import { ThemeProvider } from '@mui/material/styles';
import type { PreviewSettingsMessage } from '../shared/protocol';
import { onMessage, post, request, saveState } from './host';
import { Revealer } from './reveal';
import { ScrollSync } from './scrollSync';
import {
  applyThemeToDocument,
  DEFAULT_PREVIEW_SETTINGS,
  DEFAULT_RENDERING_SETTINGS,
  getThemeByName,
  i18n,
  isDarkTheme,
  Preview,
  type PreviewDirection,
  type PreviewSettings,
  type RenderingSettings,
} from './upstream';
import { isVsCodeDark } from './vsCodeTheme';
import './overrides.css';

const LANGUAGES: Record<string, string> = { 'zh-cn': 'zh-CN', 'zh-tw': 'zh-Hant', 'pt-br': 'pt-BR' };

function useVsCodeDark(): boolean {
  const read = () => isVsCodeDark(document.body.classList);
  const [dark, setDark] = useState(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(read()));
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

function App() {
  const [doc, setDoc] = useState<{ uri: string; path: string; content: string }>();
  const [settings, setSettings] = useState<PreviewSettingsMessage>();
  const [direction, setDirection] = useState<PreviewDirection>('auto');
  const [exportLabel, setExportLabel] = useState('');
  const vsCodeDark = useVsCodeDark();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let shown = { uri: '', content: '' };
    const revealer = new Revealer(rootRef.current!, (line) => {
      const loadedImages = [...rootRef.current!.querySelectorAll('img')].filter((img) => img.naturalWidth > 0).length;
      post({ type: 'revealed', uri: shown.uri, line, loadedImages });
    });
    const sync = new ScrollSync(rootRef.current!, (line) => post({ type: 'scrolled', uri: shown.uri, line }));
    const unsubscribe = onMessage((message) => {
      switch (message.type) {
        case 'settings':
          setSettings(message.settings);
          return;
        case 'document':
          if (message.uri !== shown.uri) {
            revealer.cancel();
            saveState({ uri: message.uri });
          }
          sync.update(message.content, message.uri !== shown.uri);
          shown = { uri: message.uri, content: message.content };
          setDoc({ uri: message.uri, path: message.path, content: message.content });
          if (message.reveal) {
            sync.release();
            revealer.request(message.content, message.reveal);
          } else {
            revealer.update(message.content);
          }
          return;
        case 'reveal':
          if (message.uri !== shown.uri) return;
          sync.release();
          revealer.request(shown.content, message.reveal);
          return;
        case 'scroll':
          if (message.uri === shown.uri && revealer.yieldPosition()) sync.follow(message.line);
          return;
      }
    });
    post({ type: 'ready' });
    return unsubscribe;
  }, []);

  const theme = !settings || settings.theme === 'auto' ? (vsCodeDark ? 'dark' : 'default') : settings.theme;
  // Until the settings arrive, the page has the background of the editor, see overrides.css.
  const known = settings !== undefined;
  useLayoutEffect(() => {
    if (known) applyThemeToDocument(theme);
  }, [known, theme]);

  useEffect(() => {
    if (!settings) return;
    const language = settings.language.toLowerCase();
    void i18n
      .changeLanguage(LANGUAGES[language] ?? language.split('-')[0])
      .then(() => setExportLabel(i18n.t('preview.export', 'Export')));
  }, [settings]);

  const rendering = useMemo<RenderingSettings>(
    () => ({
      ...DEFAULT_RENDERING_SETTINGS,
      enableKatex: settings?.enableKatex ?? true,
      enableMermaid: settings?.enableMermaid ?? true,
      enablePlantUml: settings?.enablePlantUml ?? true,
      enableEmoji: settings?.enableEmoji ?? true,
      // The CSP blocks the inline scripts of the slide iframes.
      enableMarp: false,
    }),
    [settings],
  );
  const preview = useMemo<PreviewSettings>(
    () => ({
      ...DEFAULT_PREVIEW_SETTINGS,
      tableLayout: settings?.tableLayout ?? DEFAULT_PREVIEW_SETTINGS.tableLayout,
      fontFamily: settings?.fontFamily ?? '',
    }),
    [settings],
  );

  return (
    <div ref={rootRef} data-scheme={isDarkTheme(theme) ? 'dark' : 'light'} style={{ height: '100vh' }}>
      {/* Export is not implemented, so hide its button and put the settings button in its place. The translated label is the only way to identify it. */}
      <style>{`button[aria-label=${JSON.stringify(exportLabel)}] { visibility: hidden; }`}</style>
      {doc && settings && (
        <ThemeProvider theme={getThemeByName(theme)}>
          <Preview
            content={doc.content}
            filePath={doc.path}
            darkMode={isDarkTheme(theme)}
            theme={theme}
            globalVariables={settings.variables}
            zoomLevel={settings.zoom}
            renderingSettings={rendering}
            previewSettings={preview}
            direction={direction}
            onDirectionChange={setDirection}
            viewMode="preview"
          />
          <Tooltip title={settings.settingsLabel}>
            <IconButton
              size="small"
              sx={{ position: 'fixed', top: 8, right: 8 }}
              onClick={() => void request({ method: 'openSettings' })}
            >
              <Settings />
            </IconButton>
          </Tooltip>
        </ThemeProvider>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
