import { describe, expect, it } from 'vitest';
import { resolvePaper } from '../../../passkit/template/paper.ts';
import { canonical, pdfFingerprint } from './pdf-cache.ts';

const BASE = { schema: 1, size: 'a4', barcode: 'qr' };
const paper = (extra: Record<string, unknown> = {}) => resolvePaper({ ...BASE, ...extra });
const print = (extra?: Record<string, unknown>) =>
  pdfFingerprint({ sheet: { design: paper(extra) } });

describe('canonical', () => {
  it('reads Maps and Sets in full, sorted, at any depth', () => {
    const a = canonical({
      m: new Map<string, unknown>([
        ['b', new Map<string, unknown>([['x', 1]])],
        ['a', 2],
      ]),
      s: new Set(['q', 'p']),
    });
    const b = canonical({
      s: new Set(['p', 'q']),
      m: new Map<string, unknown>([
        ['a', 2],
        ['b', new Map<string, unknown>([['x', 1]])],
      ]),
    });
    expect(a).toBe(b);
    expect(a).not.toBe(
      canonical({
        m: new Map<string, unknown>([
          ['a', 2],
          ['b', new Map<string, unknown>([['x', 2]])],
        ]),
        s: new Set(['p', 'q']),
      }),
    );
    expect(canonical(new Map<string, unknown>([['k', 'v']]))).toContain('"k"');
  });
});

describe('print fingerprint follows every custom change', () => {
  const slot = (edit: Record<string, unknown>) => ({ custom: { slots: { title: edit } } });
  const changes: Record<string, Record<string, unknown>> = {
    label: slot({ label: 'Name' }),
    'other label': slot({ label: 'Guest' }),
    hide: slot({ hide: true }),
    rebind: slot({ role: 'venue' }),
    'other rebind': slot({ role: 'address' }),
    option: { custom: { options: { tone: 'dark' } } },
    'other option': { custom: { options: { tone: 'light' } } },
    palette: { palette: { bg: '#000000', fg: '#ffffff', accent: '#ff0000' } },
    'other palette': { palette: { bg: '#000000', fg: '#ffffff', accent: '#00ff00' } },
    art: { art: { front: 'print-front' } },
    'other art': { art: { front: 'print-back' } },
    logo: { logo: 'hide' },
    back: { back: [{ text: 'Bring ID' }] },
    'other back': { back: [{ text: 'Bring cash' }] },
  };

  it('gives each change its own fingerprint', async () => {
    const seen = new Map<string, string>([['none', await print()]]);
    for (const [name, extra] of Object.entries(changes)) {
      const fp = await print(extra);
      const same = [...seen].find(([, v]) => v === fp);
      expect(same, `${name} matches ${same?.[0]}`).toBeUndefined();
      seen.set(name, fp);
    }
  });
});
