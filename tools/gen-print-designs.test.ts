import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildPrintDesignFiles,
  buildPrintDesigns,
  collectPrintDesigns,
  FIXTURE_ROOTS,
  ROOTS,
  staleFiles,
} from './gen-print-designs.ts';

const repo = resolve(import.meta.dirname, '..');
const temps: string[] = [];
afterEach(() => {
  for (const t of temps.splice(0)) rmSync(t, { recursive: true, force: true });
});

/** A copy of the fixture roots to break. */
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'print-designs-'));
  temps.push(dir);
  for (const sub of ['fixtures', 'motifs'])
    cpSync(join(repo, 'src/passkit/print', sub), join(dir, 'src/passkit/print', sub), {
      recursive: true,
    });
  return dir;
}

describe('gen-print-designs', () => {
  it('builds the fixtures the same way twice, sorted, resolved and with the id table', () => {
    const a = buildPrintDesigns(FIXTURE_ROOTS, repo);
    expect(buildPrintDesigns(FIXTURE_ROOTS, repo)).toBe(a);
    const r = collectPrintDesigns(FIXTURE_ROOTS, repo);
    expect(r.designs.map((d) => d.id)).toEqual([
      'fixture-alternate',
      'fixture-regions',
      'fixture-signature',
    ]);
    expect(r.designs[0]?.extends).toBeUndefined();
    const motifs = r.motifs.map((m) => m.id);
    expect(motifs).toEqual([...motifs].sort());
    expect(motifs).toEqual(expect.arrayContaining(['phone-frame', 'rosette']));
    expect(r.ids.designs['fixture-alternate']).toEqual({
      aliases: ['fixture-old'],
      slots: [
        'band',
        'bg',
        'code',
        'photo',
        'r-details',
        'r-foot',
        'r-info',
        'r-lead',
        'site',
        'terms',
        'tile-plate',
        'title',
        'typed',
        'uses',
      ],
    });
    const line = a.split('\n').find((l) => l.startsWith('export const PRINT_IDS = '));
    expect(line && JSON.parse(line.slice('export const PRINT_IDS = '.length, -1))).toEqual(r.ids);
    expect(a).toContain("marker: 'print-designs:registry'");
  });

  it('matches the committed registry, index and design modules', () => {
    expect(staleFiles(buildPrintDesignFiles(ROOTS, repo), repo)).toEqual([]);
    expect(readFileSync(join(repo, 'src/generated/print-designs.ts'), 'utf8')).toBe(
      buildPrintDesigns(ROOTS, repo),
    );
  });

  it('reports a missing design module and one left behind', () => {
    const files = buildPrintDesignFiles(FIXTURE_ROOTS, repo);
    const stale = staleFiles(files, repo);
    expect(stale).toContain('src/generated/print-designs/fixture-alternate.ts');
    expect(stale).toContain('src/generated/print-designs/big-name.ts');
  });

  it('fails on a duplicate alias, an unknown offer, a wrong folder and a checkDesign issue', () => {
    const dir = scratch();
    const file = (id: string) => join(dir, 'src/passkit/print/fixtures/designs', id, 'design.json');
    const alt = JSON.parse(readFileSync(file('fixture-alternate'), 'utf8'));
    writeFileSync(
      file('fixture-alternate'),
      JSON.stringify({ ...alt, aliases: ['fixture-signature'] }),
    );
    const sig = JSON.parse(readFileSync(file('fixture-signature'), 'utf8'));
    sig.offers = ['nowhere'];
    sig.formats['card-landscape'].front.slots.push({
      ...sig.formats['card-landscape'].front.slots[4],
      id: 'code-2',
    });
    writeFileSync(file('fixture-signature'), JSON.stringify(sig));
    mkdirSync(join(dir, 'src/passkit/print/fixtures/designs/misnamed'));
    writeFileSync(file('misnamed'), JSON.stringify({ ...sig, id: 'other', offers: undefined }));
    const run = () => collectPrintDesigns(FIXTURE_ROOTS, dir);
    expect(run).toThrow(/fixture-signature is already used by design fixture-alternate/);
    expect(run).toThrow(/offers unknown design nowhere/);
    expect(run).toThrow(/the folder must be named other/);
    expect(run).toThrow(/PRINT_CODE_COUNT/);
  });

  it('fails a design whose baseline loses a kept block on the worst-case sample', () => {
    const dir = scratch();
    const file = join(dir, 'src/passkit/print/fixtures/designs/fixture-regions/design.json');
    const d = JSON.parse(readFileSync(file, 'utf8'));
    type Front = {
      baseline?: Record<string, unknown[]>;
      slots: { id: string; boxes?: { h: number; w: number }[] }[];
    };
    for (const f of Object.values(d.formats) as { front?: Front }[]) {
      if (!f.front?.baseline?.lead) continue;
      const keep = (id: string) => ({ id, kind: 'image', slot: 'print-image-1', keep: true });
      f.front.baseline.lead = [keep('seat'), keep('seat2')];
      for (const box of f.front.slots.find((q) => q.id === 'r-lead')?.boxes ?? []) {
        box.h = 8;
        box.w = 20;
      }
    }
    writeFileSync(file, JSON.stringify(d));
    expect(() => collectPrintDesigns(FIXTURE_ROOTS, dir)).toThrow(/kept baseline block seat2? is /);
  });
});

describe('baseline parts in the generator', () => {
  const root = (dir: string, ...p: string[]) => join(dir, 'src/passkit/print/fixtures', ...p);

  it('expands baselineFrom so the registry holds plain block lists', () => {
    const dir = scratch();
    const file = root(dir, 'designs/fixture-regions/design.json');
    const d = JSON.parse(readFileSync(file, 'utf8'));
    const front = d.formats['card-landscape'].front;
    const inline = front.baseline;
    front.baseline = undefined;
    front.baselineFrom = { part: 'baseline-fixture' };
    writeFileSync(file, JSON.stringify(d));
    const out = collectPrintDesigns(FIXTURE_ROOTS, dir);
    const got = out.designs.find((x) => x.id === 'fixture-regions')?.formats['card-landscape']
      ?.front;
    expect(got?.baseline).toEqual(inline);
    expect(got?.baselineFrom).toBeUndefined();
    expect(out.parts.map((p) => p.id)).not.toContain('baseline-fixture');
  });

  it('fails on an invalid part and on an unknown part', () => {
    const dir = scratch();
    writeFileSync(
      root(dir, 'parts/baseline-fixture.json'),
      JSON.stringify({
        id: 'baseline-fixture',
        regions: {
          cutout: [{ id: 'c', kind: 'code', link: 'org-site' }],
          lead: [{ id: 'a', kind: 'note', text: '{{now}}' }],
        },
      }),
    );
    const file = root(dir, 'designs/fixture-regions/design.json');
    const d = JSON.parse(readFileSync(file, 'utf8'));
    d.formats['card-landscape'].front.baselineFrom = { part: 'baseline-nope' };
    writeFileSync(file, JSON.stringify(d));
    const run = () => collectPrintDesigns(FIXTURE_ROOTS, dir);
    expect(run).toThrow(/cutout does not allow/);
    expect(run).toThrow(/not available on paper/);
    expect(run).toThrow(/unknown baseline part baseline-nope/);
  });
});
