import { describe, expect, it } from 'vitest';
import { resolvePaper } from '../../../passkit/template/paper.ts';
import type { PaperContent } from '../../../passkit/template/paper-content.ts';
import type { PaperTicket } from './paper.ts';
import { paperHash } from './paper-hash.ts';

const ticket = (over: Partial<PaperContent> = {}): PaperTicket => ({
  design: resolvePaper(undefined),
  content: {
    brand: 'Northwind',
    kind: 'admission',
    ink: 'color',
    colors: { bg: '#112233', fg: '#ffffff', label: '#cccccc' },
    logo: true,
    title: 'Spring Gala',
    kicker: 'Event ticket',
    noun: 'Ticket',
    start: '2026-12-01T19:00:00Z',
    zone: 'UTC',
    venue: 'Hall',
    holder: 'Ada Lovelace',
    facts: [{ label: 'Seat', text: '12' }],
    bring: ['This page'],
    help: ['Ask at the door'],
    extras: [],
    ...over,
  } as PaperContent,
  files: { logo: 'logo.png' },
});

describe('paperHash', () => {
  it('is 64 hex and stable', async () => {
    expect(await paperHash(ticket())).toMatch(/^[0-9a-f]{64}$/);
    expect(await paperHash(ticket())).toBe(await paperHash(ticket()));
  });

  it('ignores copy, kind, ink, colours and size: a paper deploy never stales a print', async () => {
    const base = await paperHash(ticket());
    const other = ticket({
      kind: 'membership',
      ink: 'mono',
      kicker: 'Entry pass',
      noun: 'Pass',
      bring: ['Something else'],
      colors: { bg: '#000000', fg: '#ffffff', label: '#999999' },
    });
    other.design = { ...other.design, size: 'cr80' };
    expect(await paperHash(other)).toBe(base);
  });

  it('follows the pass: the holder, the time and a fact change it', async () => {
    const base = await paperHash(ticket());
    expect(await paperHash(ticket({ holder: 'Grace Hopper' }))).not.toBe(base);
    expect(await paperHash(ticket({ start: '2026-12-02T19:00:00Z' }))).not.toBe(base);
    expect(await paperHash(ticket({ facts: [{ label: 'Seat', text: '13' }] }))).not.toBe(base);
    expect(await paperHash(ticket({ help: ['Call 555-0100'] }))).not.toBe(base);
  });

  it('ignores a fact label, which is copy', async () => {
    const base = await paperHash(ticket());
    expect(await paperHash(ticket({ facts: [{ label: 'Place', text: '12' }] }))).toBe(base);
  });
});

describe('paperHash with a design', () => {
  const GOLDEN = '087c61b4e92bf42a5c85c6880309675696def1c1ec616aab191bc39d3875133f';

  it("today's ticket keeps its hash", async () => {
    expect(await paperHash(ticket())).toBe(GOLDEN);
    expect(await paperHash(ticket({ bound: {}, back: [] }))).toBe(GOLDEN);
  });

  it('follows bound values, keyed by binding and not by slot', async () => {
    const base = await paperHash(ticket());
    const a = await paperHash(ticket({ bound: { 'role:venue': 'Hall' } }));
    expect(a).not.toBe(base);
    expect(await paperHash(ticket({ bound: { 'role:venue': 'Hall' } }))).toBe(a);
    expect(await paperHash(ticket({ bound: { 'role:venue': 'Arena' } }))).not.toBe(a);
  });

  it("leaves the org's own words (text bindings) out", async () => {
    const base = await paperHash(ticket());
    expect(await paperHash(ticket({ bound: { 'text:Hello': 'Hello' } }))).toBe(base);
    const a = await paperHash(ticket({ bound: { 'role:venue': 'Hall', 'text:Hello': 'Hello' } }));
    expect(await paperHash(ticket({ bound: { 'role:venue': 'Hall', 'text:Bye': 'Bye' } }))).toBe(a);
  });

  it('follows a derived back block and ignores a fixed one', async () => {
    const base = await paperHash(ticket());
    const fixed = [{ title: 'Note', lines: ['Hi'], derived: false }];
    expect(await paperHash(ticket({ back: fixed }))).toBe(base);
    const derived = [{ title: 'Note', lines: ['Seat 12'], derived: true }];
    expect(await paperHash(ticket({ back: derived }))).not.toBe(base);
  });

  describe('block lists', () => {
    const withBlocks = (blocks: unknown[], over: Partial<PaperContent> = {}): PaperTicket => ({
      ...ticket(over),
      design: { ...resolvePaper(undefined), blocks: { regions: { info: { blocks } } } } as never,
    });
    const a = { id: 'a', kind: 'note', text: 'Bring a coat' };
    const b = { id: 'b', kind: 'note', text: 'No re-entry' };

    it('keeps the hash of a template without blocks', async () => {
      const base = await paperHash(ticket());
      expect(await paperHash(withBlocks([]))).toBe(base);
      expect(await paperHash(withBlocks([a]))).not.toBe(base);
    });
    it('follows a reorder and a rewording', async () => {
      const one = await paperHash(withBlocks([a, b]));
      expect(await paperHash(withBlocks([b, a]))).not.toBe(one);
      expect(await paperHash(withBlocks([{ ...a, text: 'Bring two coats' }, b]))).not.toBe(one);
    });
    it('follows a field value as before', async () => {
      const f = { id: 'f', kind: 'note', text: '{{fields.section}}' };
      const x = await paperHash(withBlocks([f], { bound: { 'field:section': 'A' } }));
      expect(await paperHash(withBlocks([f], { bound: { 'field:section': 'B' } }))).not.toBe(x);
    });
  });
});
