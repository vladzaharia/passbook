import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../../lib/test-utils.tsx';
import type { ClientReason, OutcomeKind } from '../machine/types.ts';
import { toneOf } from './tone.ts';
import { VerdictGlyph } from './verdict-glyph.tsx';

const SHAPE_OF = { ok: 'circle', heads_up: 'path', refused: 'path', system: 'rect' } as const;

/** The kind each client-only reason is raised with (`machine/outcome.ts` call sites) and the glyph it must draw. */
const CLIENT: [ClientReason, OutcomeKind, keyof typeof SHAPE_OF][] = [
  ['network', 'system', 'system'],
  ['timeout', 'system', 'system'],
  ['unconfirmed', 'system', 'system'],
  ['still_unconfirmed', 'system', 'system'],
  ['server', 'system', 'system'],
  ['rate_limited', 'system', 'system'],
  ['add_link', 'system', 'system'],
  ['offline_decide', 'heads_up', 'heads_up'],
  ['saved_offline', 'queued', 'ok'],
  ['basic_listed', 'queued', 'ok'],
  ['basic_unverified', 'heads_up', 'heads_up'],
  ['basic_repeat', 'heads_up', 'heads_up'],
  ['not_listed', 'refused', 'refused'],
  ['forbidden', 'refused', 'refused'],
];

describe('one glyph per verdict', () => {
  it.each(CLIENT)('%s (%s) draws the %s glyph', (_reason, kind, glyph) => {
    const tone = toneOf(kind);
    expect(tone).toBe(glyph);
    const { container } = render(<VerdictGlyph kind={tone} size="disc" />);
    const svg = container.querySelector('svg');
    expect(svg?.dataset.kind).toBe(glyph);
    expect(svg?.querySelector(SHAPE_OF[glyph])).not.toBeNull();
  });
  it('offline_decide is yellow, never grey', () => {
    expect(toneOf('heads_up')).not.toBe('system');
  });
  it('draws the checking and choose marks in the system glyph', () => {
    for (const kind of ['checking', 'choose']) {
      const { container } = render(<VerdictGlyph kind={kind} size="disc" />);
      expect(container.querySelector('rect')).not.toBeNull();
    }
  });
});
