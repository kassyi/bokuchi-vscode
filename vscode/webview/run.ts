/** Original Markdown of each rendering run. useProcessedMarkdown calls process_markdown, then parseMarkdownToHtml. */
const HISTORY = 20;
const sources = new Map<number, string>();
let id = 0;

export function beginRun(content: string): void {
  sources.set(++id, content);
  sources.delete(id - HISTORY);
}

/** The run that started last. Upstream discards the result of a run that was overtaken. */
export function currentRun(): { id: number; source: string } {
  return { id, source: sources.get(id) ?? '' };
}

export function sourceOf(run: number): string | undefined {
  return sources.get(run);
}
