/** How long the text editor may take to finish a scroll that the extension started. `editor.smoothScrolling` takes 125 ms. */
const QUIET_MS = 200;
/** Once it has arrived and nothing new was requested for this time, any other position comes from the user. */
const SETTLED_MS = 50;

/** Decides which scroll events of the text editor come from the user. */
export class ScrollGate {
  private quietUntil = 0;
  private expectedAt = 0;
  private arrived = false;
  private top: number | undefined;
  private requested: number | undefined;

  constructor(private readonly now: () => number = Date.now) {}

  /** The text editor is about to scroll, but not because the user scrolls it. `line` is where its top should end up, if known. */
  expect(line?: number): void {
    this.expectedAt = this.now();
    this.quietUntil = this.expectedAt + QUIET_MS;
    this.requested = line;
    this.arrived = this.isRequested(this.top);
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
    if (!moved) return false;
    const now = this.now();
    const requested = this.isRequested(top);
    const wasArrived = this.arrived;
    if (now < this.quietUntil) {
      this.arrived ||= requested;
      if (requested || !wasArrived || now - this.expectedAt < SETTLED_MS) return false;
    }
    this.quietUntil = 0;
    this.requested = undefined;
    this.arrived = false;
    // A slow editor can report the requested position after the time is over.
    return !requested || wasArrived;
  }

  private isRequested(top: number | undefined): boolean {
    return top !== undefined && this.requested !== undefined && Math.abs(top - this.requested) < 1;
  }
}
