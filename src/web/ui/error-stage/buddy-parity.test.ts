import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../../..');
const rig = readFileSync(resolve(root, 'assets/error-scenes/buddy-rig.js'), 'utf8');
const art = readFileSync(resolve(root, 'src/web/ui/art/wallet.tsx'), 'utf8');

const constant = (src: string, name: string) =>
  new RegExp(`const ${name} = '([^']+)'`).exec(src)?.[1];

// The rig animates limbs the React art cannot (per-frame transforms, held props), so it redraws the
// Buddy from the same geometry. These pin that geometry to the app's own art.
describe('the rig draws the app Buddy', () => {
  it.each(['CARD', 'LEG_L', 'LEG_R'])('shares %s with art/wallet.tsx', (name) => {
    const fromArt = constant(art, name);
    expect(fromArt).toBeTruthy();
    expect(constant(rig, name)).toBe(fromArt);
  });

  it('shares the smile', () => {
    const smile = /export const SMILE = '([^']+)'/.exec(art)?.[1];
    expect(smile).toBeTruthy();
    expect(rig).toContain(`d="${smile}"`);
  });

  it('shares the body and screen rectangles', () => {
    for (const rect of [
      'x="16" y="30" width="64" height="36" rx="9"',
      'x="36" y="37" width="24" height="16" rx="7"',
    ])
      expect(rig).toContain(rect);
  });
});
