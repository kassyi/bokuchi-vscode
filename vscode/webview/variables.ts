const VAR_PREFIX = '<!-- @var ';
const SUFFIX = ' -->';

/** Same variable expansion as process_variables in src-tauri/src/variable_processor.rs. */
export function expandVariables(content: string, globals: Record<string, string>): string {
  const variables = new Map(Object.entries(globals));
  const lines = content.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  // Rust's str::lines() yields no empty line after a trailing newline.
  if (lines[lines.length - 1] === '') lines.pop();

  const kept = lines.filter((line) => {
    const trimmed = line.trim();
    if (
      trimmed.startsWith(VAR_PREFIX) &&
      trimmed.endsWith(SUFFIX) &&
      trimmed.length >= VAR_PREFIX.length + SUFFIX.length
    ) {
      const body = trimmed.slice(VAR_PREFIX.length, trimmed.length - SUFFIX.length);
      const colon = body.indexOf(':');
      if (colon >= 0) variables.set(body.slice(0, colon).trim(), body.slice(colon + 1).trim());
      return false;
    }
    return !(trimmed.startsWith('<!-- @include:') && trimmed.endsWith(SUFFIX));
  });

  return kept.join('\n').replace(/\{\{([^}]+)\}\}/g, (match, name: string) => variables.get(name.trim()) ?? match);
}
