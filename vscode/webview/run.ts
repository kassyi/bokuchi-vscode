/** Original Markdown of each rendering run, and the same text with variables expanded. useProcessedMarkdown calls process_markdown, then parseMarkdownToHtml. */
const HISTORY = 20;
const sources = new Map<number, { source: string; expanded: string }>();
let id = 0;

export function beginRun(source: string, expanded: string): void {
  sources.set(++id, { source, expanded });
  sources.delete(id - HISTORY);
}

/** The run that started last. Upstream discards the result of a run that was overtaken. */
export function currentRun(): { id: number; source: string; expanded: string } {
  return { id, ...(sources.get(id) ?? { source: '', expanded: '' }) };
}

export function sourceOf(run: number): string | undefined {
  return sources.get(run)?.source;
}
