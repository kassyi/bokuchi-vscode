import { describe, expect, it } from 'vitest';
import { ScrollGate } from '../../extension/scrollGate';

function setup() {
  const clock = { now: 1000 };
  return { clock, gate: new ScrollGate(() => clock.now) };
}

describe('ScrollGate', () => {
  it('accepts every new top line without a delay', () => {
    const { gate } = setup();
    expect([5, 6, 7].map((n) => gate.accept(n))).toEqual([true, true, true]);
  });
  it('ignores an event that leaves the top line where it is', () => {
    const { gate } = setup();
    gate.accept(5);
    expect(gate.accept(5)).toBe(false);
  });
  it('ignores all steps of a smooth scroll that the preview caused', () => {
    const { gate, clock } = setup();
    gate.accept(0);
    gate.expect(40.6);
    for (const top of [10, 30, 40]) {
      clock.now += 40;
      expect(gate.accept(top)).toBe(false);
    }
  });
  it('ignores the requested position even when it comes late, but only once', () => {
    const { gate, clock } = setup();
    gate.expect(40.6);
    clock.now += 500;
    expect(gate.accept(40)).toBe(false);
    expect(gate.accept(41)).toBe(true);
    expect(gate.accept(40)).toBe(true);
  });
  it('accepts the user again right after the quiet time', () => {
    const { gate, clock } = setup();
    gate.expect(40);
    gate.accept(40);
    clock.now += 200;
    expect(gate.accept(41)).toBe(true);
  });
  it('accepts the user before the quiet time is over once the requested position has arrived', () => {
    const { gate, clock } = setup();
    gate.expect(40.6);
    clock.now += 20;
    expect(gate.accept(40)).toBe(false);
    clock.now += 60;
    expect(gate.accept(43)).toBe(true);
    expect(gate.accept(46)).toBe(true);
  });
  it('ignores late steps while the preview keeps scrolling back and forth', () => {
    const { gate, clock } = setup();
    gate.expect(40);
    clock.now += 16;
    gate.expect(43);
    clock.now += 16;
    gate.expect(40.5);
    expect(gate.accept(40)).toBe(false);
    clock.now += 10;
    expect(gate.accept(43)).toBe(false);
    clock.now += 10;
    expect(gate.accept(40)).toBe(false);
  });
  it('accepts the first position of another file', () => {
    const { gate } = setup();
    gate.accept(5);
    gate.expect(5);
    gate.reset();
    expect(gate.accept(5)).toBe(true);
  });
});
