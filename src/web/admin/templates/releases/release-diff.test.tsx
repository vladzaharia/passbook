import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { ReleaseDiff } from './release-diff.tsx';

const text = (t: string) => ({ type: 'text' as const, text: t });
const groups = [
  {
    group: 'colors' as const,
    rows: [
      {
        label: 'Background',
        kind: 'added' as const,
        from: null,
        to: { type: 'color' as const, color: 'rgb(20,26,43)' },
      },
    ],
    more: 0,
  },
  {
    group: 'front' as const,
    rows: [
      { label: 'Since', kind: 'added' as const, from: null, to: text('2026-01-01T00:00:00Z') },
    ],
    more: 0,
  },
  {
    group: 'back' as const,
    rows: [
      { label: 'Back: Note', kind: 'added' as const, from: null, to: text('') },
      { label: 'Back: Terms', kind: 'added' as const, from: null, to: text('Show the code.') },
    ],
    more: 0,
  },
];

it('lists a colour as a hex, a date as a day, and leaves out added fields with no value', () => {
  render(<ReleaseDiff groups={groups} image={() => ''} />);
  expect(screen.getByText('#141A2B')).toBeInTheDocument();
  expect(screen.getByText('Jan 1, 2026')).toBeInTheDocument();
  expect(screen.getByText('Show the code.')).toBeInTheDocument();
  expect(screen.queryByText('Back: Note')).toBeNull();
});

it('lists a link change as text, never a live link', () => {
  const links = [
    {
      group: 'links' as const,
      rows: [
        {
          label: 'URL',
          kind: 'changed' as const,
          from: text('https://real.example/pay'),
          to: text('https://real-example.pay'),
        },
      ],
      more: 0,
    },
  ];
  render(<ReleaseDiff groups={links} image={() => ''} />);
  expect(screen.getByText('https://real.example/pay')).toBeInTheDocument();
  expect(screen.getByText('https://real-example.pay')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Links' })).toBeInTheDocument();
  expect(screen.queryByRole('link')).toBeNull();
});

it('keeps a group whose only change is hidden by the cut and says how many', () => {
  render(<ReleaseDiff groups={[{ group: 'links', rows: [], more: 3 }]} image={() => ''} />);
  expect(screen.getByText('and 3 more')).toBeInTheDocument();
  expect(screen.queryByText('No visible changes.')).toBeNull();
});

it('shows 50 rows and expands to the rest, with repeated labels', async () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({
    label: 'URL',
    kind: 'added' as const,
    from: null,
    to: text(`https://e${i}.example`),
  }));
  render(<ReleaseDiff groups={[{ group: 'links', rows, more: 0 }]} image={() => ''} />);
  expect(screen.queryByText('https://e59.example')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Show 10 more' }));
  expect(screen.getByText('https://e59.example')).toBeInTheDocument();
});
