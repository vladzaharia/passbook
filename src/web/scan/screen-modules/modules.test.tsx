import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import '../../pass-card/sync-barcode.ts';
import { assets, generic } from '../../../shared/pass-view/fixtures/index.ts';
import { normalize } from '../../../shared/pass-view/index.ts';
import { AcceptedHere } from './accepted.tsx';
import { HowToScan } from './howto.tsx';
import { mediaForWays } from './media.ts';
import type { AcceptedPass } from './types.ts';

const COLORS = [
  { bg: '#0b7a6f', fg: '#ffffff', label: '#d5f1ed' },
  { bg: '#f5d98b', fg: '#0a3532', label: '#5a4a1a' },
  { bg: '#7a2e6e', fg: '#ffffff', label: '#e8c4e2' },
  { bg: '#0a3532', fg: '#ffffff', label: '#9fd6cf' },
  { bg: '#2b0f27', fg: '#ffffff', label: '#d9b3d3' },
  { bg: '#1d4ed8', fg: '#ffffff', label: '#bfd0ff' },
  { bg: '#b45309', fg: '#ffffff', label: '#fde9bd' },
];
const NAMES = [
  'Monthly',
  'Day pass',
  'Season',
  '10-class pack',
  'Harbor Nights',
  'Winter Market',
  'Guest',
];

/** `n` accepted passes. `render`: with a mini PassCard view; otherwise silhouette only. */
function acceptedPasses(n: number, render = true): AcceptedPass[] {
  return Array.from({ length: n }, (_, i) => {
    const colors = COLORS[i % COLORS.length] as AcceptedPass['colors'];
    const name = NAMES[i % NAMES.length] as string;
    const view = render
      ? normalize(
          {
            ...generic,
            description: name,
            organizationName: 'Rain City Fit',
            backgroundColor: `rgb(${hex(colors.bg)})`,
            foregroundColor: `rgb(${hex(colors.fg)})`,
            labelColor: `rgb(${hex(colors.label)})`,
          },
          { assets, now: new Date('2026-10-31T12:00:00Z'), timeZone: 'America/Los_Angeles' },
        )
      : undefined;
    return {
      key: `k${i}`.padEnd(16, '0'),
      name,
      style: 'generic',
      colors,
      art: { logoText: 'Rain City Fit' },
      view,
    };
  });
}

function hex(h: string) {
  return [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16)).join(', ');
}

const MEDIA = ['wallet', 'tag', 'print'] as const;

describe('AcceptedHere', () => {
  it('renders nothing when the door takes no forms', () => {
    const { container } = render(<AcceptedHere media={[]} passes={acceptedPasses(3)} more={4} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("look='inline' adds the modifier class; the default does not", () => {
    const { container, rerender } = render(
      <AcceptedHere media={[...MEDIA]} passes={[]} more={0} look="inline" />,
    );
    expect(container.querySelector('section')).toHaveClass('sm-acc-inline');
    rerender(<AcceptedHere media={[...MEDIA]} passes={[]} more={0} />);
    expect(container.querySelector('section')).not.toHaveClass('sm-acc-inline');
  });

  it('draws a plain LiveCode mark by the title only when the door accepts LiveCode', () => {
    const { container, rerender } = render(
      <AcceptedHere media={[...MEDIA]} passes={[]} more={0} look="inline" liveCodeMark />,
    );
    expect(container.querySelector('.sm-title svg.sm-title-mark')).not.toBeNull();
    rerender(<AcceptedHere media={[...MEDIA]} passes={[]} more={0} look="inline" />);
    expect(container.querySelector('.sm-title svg')).toBeNull();
  });

  it('leads with illustrated media tiles, each with a label', () => {
    const { container } = render(<AcceptedHere media={[...MEDIA, 'code']} passes={[]} more={0} />);
    expect(screen.getAllByRole('listitem').map((e) => e.textContent)).toEqual([
      'Phone wallet',
      'Card or tag',
      'Printed pass',
      'Pass code',
    ]);
    expect(container.querySelectorAll('.sm-tile svg')).toHaveLength(4);
  });

  it('tiles follow the ways: no nfc means no card tile; typed shows the code tile only when staffed', () => {
    expect(mediaForWays(['camera'])).toEqual(['wallet', 'print']);
    expect(mediaForWays(['nfc', 'camera'])).toEqual(['wallet', 'tag', 'print']);
    expect(mediaForWays(['camera', 'typed'])).toEqual(['wallet', 'print']);
    expect(mediaForWays(['camera', 'typed'], true)).toEqual(['wallet', 'print', 'code']);
    expect(mediaForWays(['typed'], true)).toEqual(['code']);
    render(<AcceptedHere media={mediaForWays(['camera'])} passes={[]} more={0} />);
    expect(screen.queryByText('Card or tag')).toBeNull();
  });

  it.each([
    ['M', 4],
    ['L', 5],
  ] as const)('caps size %s at %i cards and folds the rest into +N', (size, cap) => {
    const { container } = render(
      <AcceptedHere media={[...MEDIA]} passes={acceptedPasses(cap + 3)} more={2} size={size} />,
    );
    expect(container.querySelectorAll('.sm-pc:not(.sm-stk)')).toHaveLength(cap);
    expect(screen.getByTestId('accepted-more')).toHaveTextContent('+5');
  });

  it('M and L name the pass types under the fan; the stack reads "+N more"', () => {
    render(<AcceptedHere media={[...MEDIA]} passes={acceptedPasses(6)} more={0} size="L" />);
    expect(screen.getByText(/^Monthly, Day pass, Season/)).toBeInTheDocument();
    expect(screen.getByTestId('accepted-more')).toHaveTextContent('+1more');
  });

  it('S shows 3 names and "+N more" in one line, no cards', () => {
    const { container } = render(
      <AcceptedHere media={[...MEDIA]} passes={acceptedPasses(5)} more={1} size="S" />,
    );
    expect(container.querySelector('.sm-pc')).toBeNull();
    expect(screen.getByText('Monthly, Day pass, Season +3 more')).toBeInTheDocument();
  });

  it('shows no stack when everything fits', () => {
    render(<AcceptedHere media={[...MEDIA]} passes={acceptedPasses(3)} more={0} size="L" />);
    expect(screen.queryByTestId('accepted-more')).toBeNull();
  });

  it('counts only server overflow in the stack when nothing is cut locally', () => {
    render(<AcceptedHere media={[...MEDIA]} passes={acceptedPasses(2)} more={7} />);
    expect(screen.getByTestId('accepted-more')).toHaveTextContent('+7');
  });

  it('uses simplified cards at the default size and the full render from 120 px tall', () => {
    const { container } = render(
      <AcceptedHere media={[...MEDIA]} passes={acceptedPasses(2)} more={0} size="L" />,
    );
    expect(container.querySelectorAll('.pc-root')).toHaveLength(0);
    expect(container.querySelectorAll('svg.sm-sil')).toHaveLength(2);
  });

  it('draws a mini PassCard when render data exists and a silhouette when not', () => {
    const [a, b] = acceptedPasses(2);
    const { container } = render(
      <AcceptedHere
        media={[...MEDIA]}
        passes={[a as AcceptedPass, { ...(b as AcceptedPass), view: undefined }]}
        more={0}
        cardWidth={96}
      />,
    );
    expect(container.querySelectorAll('.pc-root')).toHaveLength(1);
    expect(container.querySelectorAll('svg.sm-sil')).toHaveLength(1);
    const cards = container.querySelectorAll('.sm-pc');
    expect(cards[0]).toHaveAttribute('data-fidelity', 'render');
    expect(cards[1]).toHaveAttribute('data-fidelity', 'silhouette');
  });

  it('passes axe', async () => {
    const { container } = render(
      <AcceptedHere media={[...MEDIA]} passes={acceptedPasses(2, false)} more={1} />,
    );
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('HowToScan', () => {
  it('renders nothing for no ways', () => {
    const { container } = render(<HowToScan ways={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows one item per way, in order', () => {
    render(<HowToScan ways={['nfc', 'camera', 'reader', 'typed']} />);
    const lines = screen.getAllByText(/./, { selector: 'b' }).map((e) => e.textContent);
    expect(lines).toEqual([
      'Tap your phone or card here',
      'Hold your code up to the camera',
      'Hold your code under the light',
      'Show your pass to staff',
    ]);
  });

  it('does not repeat a way', () => {
    render(<HowToScan ways={['nfc', 'nfc']} />);
    expect(screen.getAllByText('Tap your phone or card here')).toHaveLength(1);
  });

  it('uses the simplified art and builds the arrow into the same element', () => {
    const { container } = render(<HowToScan ways={['camera']} simple edge="right" />);
    expect(container.querySelector('svg.sm-hws')).not.toBeNull();
    expect(container.querySelector('svg.sm-hw')).toBeNull();
    expect(container.querySelectorAll('.sm-cue .sm-arrow')).toHaveLength(1);
  });

  it('has no arrow without a reader edge, and passes axe', async () => {
    const { container } = render(<HowToScan ways={['nfc']} />);
    expect(container.querySelector('.sm-arrow')).toBeNull();
    expect((await axe(container)).violations).toEqual([]);
  });
});
