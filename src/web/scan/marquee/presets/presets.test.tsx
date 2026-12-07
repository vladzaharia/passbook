import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CUSTOMER_COPY } from '../../../../shared/copy/scan-customer.ts';
import { SCREEN, type ScreenTone } from '../../result/screen-look.ts';
import type { PresetId } from '../content.ts';
import { defaultPreset, presetOverride, sizeClassOf } from '../defaults.ts';
import { MarqueeScreen } from '../marquee-screen.tsx';
import { SLOT } from '../slots.ts';

const PRESET_CLASS = { greeting: 'p3', line: 'p6', strip: 'p7' } as const;
const TONES = Object.keys(SCREEN) as ScreenTone[];
const base = { replay: 0, brandName: 'Rain City Fit', logoUrl: null };

const draw = (preset: PresetId, tone: ScreenTone, more = {}) =>
  render(<MarqueeScreen {...base} tone={tone} preset={preset} {...more} />);

describe.each(['greeting', 'line', 'strip'] as const)('preset %s', (preset) => {
  it('renders every slot kind', () => {
    const kinds = new Set<string>();
    for (const tone of TONES) {
      const { container, unmount } = draw(preset, tone, {
        draft: tone === 'review' ? { label: 'To pay', value: '$12.00' } : undefined,
      });
      const layer = container.querySelector('.layer');
      expect(layer?.classList.contains(PRESET_CLASS[preset])).toBe(true);
      expect(layer?.getAttribute('data-slot')).toBe(SLOT[tone].kind);
      const reading = SLOT[tone].kind === 'reading';
      expect(container.querySelector(reading ? '[data-testid="mq-reading"]' : 'h1')).not.toBeNull();
      kinds.add(SLOT[tone].kind);
      unmount();
    }
    expect(kinds.size).toBe(8);
  });

  it('paints the verdict word on the first frame, with no late class', () => {
    const { container } = draw(preset, 'accepted', { eyebrow: 'Hi, Priya' });
    expect(container.querySelector('h1')?.textContent).toBe(CUSTOMER_COPY.checkedIn);
    expect(container.querySelector('.late')).toBeNull();
  });

  it('keeps a refused card anonymous', () => {
    const { container } = draw(preset, 'rejected', {
      title: 'Dana R. is expired',
      eyebrow: 'Hi Dana',
      note: 'Membership expired',
    });
    expect(container.textContent).not.toMatch(/Dana|expired/i);
    expect(container.textContent).toContain(CUSTOMER_COPY.refusedLine);
  });

  it('says Waiting for connection offline, with no frame on offline, undone or hold', () => {
    const off = draw(preset, 'offline');
    expect(off.container.querySelector('h1')?.textContent).toBe(CUSTOMER_COPY.reconnecting);
    expect(off.container.querySelector('.fr')).toBeNull();
    off.unmount();
    const undone = draw(preset, 'undone');
    expect(undone.container.querySelector('.fr')).toBeNull();
    undone.unmount();
    const hold = draw(preset, 'accepted', { hold: true });
    expect(hold.container.querySelector('h1')?.textContent).toBe(CUSTOMER_COPY.holdHeadline);
    expect(hold.container.querySelector('.layer')?.getAttribute('data-slot')).toBe('hold');
    expect(hold.container.querySelector('.fr')).toBeNull();
  });

  it('has no control and no action', () => {
    const { container } = draw(preset, 'accepted');
    expect(container.querySelector('button, a, input')).toBeNull();
  });
});

describe('preset parts', () => {
  it('greeting shows the greeting and line on a verdict, line shows neither', () => {
    const more = { eyebrow: 'Hi, Priya', note: 'Good until 10 PM' };
    expect(draw('greeting', 'accepted', more).container.textContent).toContain('Hi, Priya');
    expect(draw('line', 'accepted', more).container.textContent).not.toContain('Hi, Priya');
    expect(draw('strip', 'accepted', more).container.textContent).not.toContain('Good until');
  });
  it('the strip has no brand header, the others keep it', () => {
    expect(draw('strip', 'ready').container.querySelector('.cstage-brand')).toBeNull();
    expect(draw('line', 'ready').container.querySelector('.cstage-brand')).not.toBeNull();
    expect(draw('greeting', 'ready').container.querySelector('.cstage-brand')).not.toBeNull();
  });
  it('greeting draws the real Buddy on idle only, the strip and line draw none', () => {
    expect(draw('greeting', 'ready').container.querySelector('.cstage-buddy-art')).not.toBeNull();
    expect(draw('line', 'ready').container.querySelector('.cstage-buddy-art')).toBeNull();
    expect(draw('strip', 'ready').container.querySelector('.cstage-buddy-art')).toBeNull();
  });
  it('draws the reader cue in the cue slot on idle, a passed-in cue replacing it', () => {
    for (const preset of ['greeting', 'line', 'strip'] as const) {
      const { container, unmount } = draw(preset, 'ready', { cue: <i data-testid="cue" /> });
      expect(container.querySelector('.mq-slot-cue [data-testid="cue"]')).not.toBeNull();
      unmount();
      const bare = draw(preset, 'ready');
      expect(bare.container.querySelector('.mq-slot-cue [data-testid="mq-cue"]')).not.toBeNull();
      bare.unmount();
    }
    expect(draw('greeting', 'ready').container.querySelector('.mq-slot-modules')).not.toBeNull();
  });
  it('greeting shows a glyph disc offline, with no Buddy', () => {
    const { container } = draw('greeting', 'offline');
    expect(container.querySelector('.cstage-buddy-art')).toBeNull();
    expect(container.querySelector('.gl')).not.toBeNull();
  });
  it('shows an amount under review in every preset', () => {
    for (const preset of ['greeting', 'line', 'strip'] as const) {
      const { getByTestId, unmount } = draw(preset, 'review', {
        draft: { label: 'To pay', value: '$12.00' },
      });
      expect(getByTestId('customer-draft').textContent).toContain('$12.00');
      unmount();
    }
  });
});

describe('defaults', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    window.history.pushState({}, '', '/');
  });
  it('picks by size class', () => {
    expect(sizeClassOf(744, 1133)).toBe('L');
    expect(sizeClassOf(1024, 600)).toBe('S');
    expect(defaultPreset(1024, 600)).toBe('validator');
    expect(defaultPreset(1080, 1920)).toBe('greeting');
    expect(defaultPreset(1280, 400)).toBe('strip');
    expect(defaultPreset(400, 1280)).not.toBe('strip');
  });
  it('reads ?preset= in dev and the gallery, ignores a bad value', () => {
    expect(presetOverride('?preset=line')).toBe('line');
    expect(presetOverride('?preset=nope')).toBeNull();
    expect(presetOverride('')).toBeNull();
  });
  it('ignores ?preset= in production and picks by size class', () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_E2E', '');
    window.history.pushState({}, '', '/?preset=line');
    expect(presetOverride(window.location.search)).toBeNull();
    const classes = (w: number, h: number) => {
      vi.stubGlobal('innerWidth', w);
      vi.stubGlobal('innerHeight', h);
      const { container, unmount } = render(<MarqueeScreen {...base} tone="ready" />);
      const cls = container.querySelector('.layer')?.className ?? '';
      unmount();
      return cls;
    };
    expect(classes(1024, 600)).not.toMatch(/\bp[367]\b/);
    expect(classes(1080, 1920)).toMatch(/\bp3\b/);
  });
});

describe('Buddy', () => {
  const ALL = [
    'validator',
    'greeting',
    'line',
    'strip',
    'receipt',
    'frame',
    'split',
    'desk',
  ] as const satisfies readonly PresetId[];
  const VERDICTS: ScreenTone[] = [
    'checking',
    'accepted',
    'checkedOut',
    'rejected',
    'attention',
    'undone',
    'failed',
    'offline',
  ];

  it('is on idle only, in every preset', () => {
    for (const preset of ALL) {
      for (const tone of VERDICTS) {
        const { container, unmount } = draw(preset, tone);
        expect(
          container.querySelector('.wl-buddy, .cstage-buddy, .cstage-buddy-art, .dk-buddy'),
          `${preset} ${tone}`,
        ).toBeNull();
        unmount();
      }
      for (const more of [{ hold: true }, { draft: { label: 'To pay', value: '$12.00' } }]) {
        const { container, unmount } = draw(preset, more.hold ? 'accepted' : 'review', more);
        expect(
          container.querySelector('.wl-buddy, .cstage-buddy, .cstage-buddy-art, .dk-buddy'),
          `${preset} ${JSON.stringify(more)}`,
        ).toBeNull();
        unmount();
      }
    }
  });
});
