import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CheckingGlyph, CheckingTicket } from './checking-ticket.tsx';

function mockMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: reduced && q.includes('reduce'),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

const status = () => screen.getByRole('status');

describe('CheckingTicket', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockMotion(false);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function mount(props: { glyph?: CheckingGlyph; offline?: boolean } = {}) {
    return render(
      <CheckingTicket since={Date.now()} glyph={props.glyph ?? 'camera'} offline={props.offline} />,
    );
  }

  it('keeps the ticket but drops the label when bare', () => {
    render(<CheckingTicket since={Date.now()} glyph="camera" bare />);
    act(() => void vi.advanceTimersByTime(400));
    expect(status().dataset.phase).toBe('checking');
    expect(screen.queryByText('Checking pass')).toBeNull();
  });

  it('shows nothing before 120 ms', () => {
    mount();
    expect(status().dataset.phase).toBe('quiet');
    act(() => void vi.advanceTimersByTime(119));
    expect(status().dataset.phase).toBe('quiet');
    expect(screen.queryByText('Checking pass')).toBeNull();
  });

  it('draws the ticket at 120 ms and the label at 300 ms', () => {
    mount();
    act(() => void vi.advanceTimersByTime(120));
    expect(status().dataset.phase).toBe('checking');
    expect(screen.queryByText('Checking pass')).toBeNull();
    act(() => void vi.advanceTimersByTime(180));
    expect(screen.getByText('Checking pass')).toBeInTheDocument();
  });

  it('says still checking at 1.5 s', () => {
    mount();
    act(() => void vi.advanceTimersByTime(1499));
    expect(status().dataset.phase).toBe('checking');
    act(() => void vi.advanceTimersByTime(1));
    expect(status().dataset.phase).toBe('long');
    expect(screen.getByText('Still checking…')).toBeInTheDocument();
  });

  it('goes offline at 5 s', () => {
    mount();
    act(() => void vi.advanceTimersByTime(4999));
    expect(status().dataset.phase).toBe('long');
    act(() => void vi.advanceTimersByTime(1));
    expect(status().dataset.phase).toBe('offline');
    expect(screen.getByText('Offline')).toBeInTheDocument();
  });

  it('goes offline at once when told so', () => {
    mount({ offline: true });
    expect(status().dataset.phase).toBe('offline');
  });

  it('shows the label at once and no sweep under reduced motion', () => {
    mockMotion(true);
    mount();
    act(() => void vi.advanceTimersByTime(120));
    expect(status().dataset.reduced).toBe('true');
    expect(screen.getByText('Checking pass')).toBeInTheDocument();
  });

  it.each(['camera', 'tag', 'reader', 'typed', 'pass'] as const)('renders the %s glyph', (g) => {
    const { container } = mount({ glyph: g });
    expect(status().dataset.glyph).toBe(g);
    if (g === 'pass') expect(container.querySelector('.chk-pass')).not.toBeNull();
    else expect(container.querySelector(`[data-glyph="${g}"].chk-ic`)).not.toBeNull();
  });

  it.each([
    ['scanner', 'Offline'],
    ['operator', "Can't reach the server"],
    ['customer', 'Please see staff'],
  ] as const)('says the %s offline words', (surface, words) => {
    render(<CheckingTicket since={Date.now()} glyph="pass" surface={surface} offline />);
    expect(screen.getByText(words)).toBeInTheDocument();
  });

  it('does not tick after unmount', () => {
    const { unmount } = mount();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
