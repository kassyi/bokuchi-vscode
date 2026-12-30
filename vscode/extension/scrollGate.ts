/** How long the text editor may take to finish a scroll that the extension started. `editor.smoothScrolling` takes 125 ms. */
const QUIET_MS = 200;

/** Decides which scroll events of the text editor come from the user. */
export class ScrollGate {
  private quietUntil = 0;
  private top: number | undefined;
  private requested: number | undefined;

  constructor(private readonly now: () => number = Date.now) {}

  /** The text editor is about to scroll, but not because the user scrolls it. `line` is where its top should end up, if known. */
  expect(line?: number): void {
    this.quietUntil = this.now() + QUIET_MS;
    this.requested = line;
  }

  /** Another file is shown, so its first position counts as new. */
  reset(): void {
    this.top = undefined;
    this.requested = undefined;
    this.quietUntil = 0;
  }

  /** Whether the preview should move to `top`. The event also fires when only the bottom line changes. */
  accept(top: number): boolean {
    const moved = top !== this.top;
    this.top = top;
    // A slow editor can report the requested position after the time is over.
    const arrived = this.requested !== undefined && Math.abs(top - this.requested) < 1;
    if (arrived) this.requested = undefined;
    if (this.now() < this.quietUntil) return false;
    this.requested = undefined;
    return moved && !arrived;
  }
}
