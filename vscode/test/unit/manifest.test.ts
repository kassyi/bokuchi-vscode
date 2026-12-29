import { expect, it } from 'vitest';
import manifest from '../../package.json';

it('every title bar command has an icon, including the one shown while Alt is held', () => {
  const { commands, menus } = manifest.contributes;
  const shown = menus['editor/title'].flatMap((item) => ('alt' in item && item.alt ? [item.command, item.alt] : [item.command]));
  const icons = new Map(commands.map((c) => [c.command, 'icon' in c ? c.icon : undefined]));
  // Without an icon the button collapses to a few pixels, and the click misses it.
  expect(shown.filter((command) => !icons.get(command))).toEqual([]);
});
