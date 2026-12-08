import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DisplayPageHelloSchema } from '../../shared/contracts/customer-display-bridge.ts';
import { CustomerDisplayPage, DISPLAY_PAGE_HELLO } from './customer-display.tsx';
import { registerPageShell, resetPageShell } from './platform/page-shell.ts';
import { sound } from './sound/player.ts';

afterEach(() => {
  delete window.PassBookCustomerDisplay;
  vi.unstubAllGlobals();
});

describe('customer display hello', () => {
  const bridge = () => ({
    status: 'ready' as const,
    revision: 0,
    onmessage: null as ((event: { data: string }) => void) | null,
    hello: vi.fn(),
  });

  it('tells the shell what the page draws, validated by the contract', () => {
    const b = bridge();
    window.PassBookCustomerDisplay = b;
    render(<CustomerDisplayPage />);
    expect(b.hello).toHaveBeenCalledTimes(1);
    expect(b.hello).toHaveBeenCalledWith({ features: ['customerView'], level: 2 });
    expect(
      DisplayPageHelloSchema.parse(JSON.parse(JSON.stringify(b.hello.mock.calls[0]?.[0]))),
    ).toEqual(DISPLAY_PAGE_HELLO);
  });

  it('survives a shell whose hello throws', () => {
    const b = bridge();
    b.hello.mockImplementation(() => {
      throw new Error('no channel');
    });
    window.PassBookCustomerDisplay = b;
    expect(() => render(<CustomerDisplayPage />)).not.toThrow();
    expect(b.hello).toHaveBeenCalledTimes(1);
  });

  it('does not send hello again on a re-render', () => {
    const b = bridge();
    window.PassBookCustomerDisplay = b;
    const view = render(<CustomerDisplayPage />);
    view.rerender(<CustomerDisplayPage />);
    expect(b.hello).toHaveBeenCalledTimes(1);
  });

  it('sends nothing without a bridge or a hello channel', () => {
    expect(() => render(<CustomerDisplayPage />)).not.toThrow();
    cleanup();
    window.PassBookCustomerDisplay = { status: 'ready', revision: 0, onmessage: null };
    expect(() => render(<CustomerDisplayPage />)).not.toThrow();
  });
});

describe('customer display level 2', () => {
  const base = {
    v: 1,
    ref: 'r1',
    at: 1,
    where: '',
    greet: null,
    chips: [],
    panel: null,
    lines: [],
    milestone: null,
    test: false,
  };
  const okView = {
    ...base,
    screen: 'ok',
    band: { headline: 'Checked in', sub: null },
    liveCode: true,
  };
  const deskView = {
    ...base,
    screen: 'see_desk',
    band: { headline: 'Please see the desk', sub: null },
  };
  const info = {
    rev: '0123456789abcdef',
    media: ['wallet', 'tag'],
    passes: [],
    more: 0,
    ways: ['camera', 'nfc'],
    marks: [],
    liveCodeMark: true,
  };
  const display = {
    modules: [
      { kind: 'accepted', on: true, position: 'auto', show: 'tiles' },
      { kind: 'message', on: true, position: 'auto', text: 'Bags are checked' },
    ],
  };
  const setup = () => {
    vi.stubGlobal(
      'matchMedia',
      (query: string) => ({ matches: false, media: query }) as MediaQueryList,
    );
    const bridge = {
      status: 'ready' as const,
      revision: 0,
      onmessage: null as ((event: { data: string }) => void) | null,
    };
    window.PassBookCustomerDisplay = bridge;
    const view = render(<CustomerDisplayPage />);
    const send = (message: unknown) =>
      act(async () => {
        bridge.onmessage?.({ data: JSON.stringify(message) });
      });
    return { ...view, send };
  };

  it('dims through the overlay only: a role page never offers the shell', async () => {
    const sent: unknown[] = [];
    registerPageShell(
      {
        has: () => true,
        brightness: (...args) => {
          sent.push(args);
          return Promise.resolve({ ok: true });
        },
      },
      () => undefined,
    );
    const { send } = setup();
    await send({ status: 'ready', revision: 1, view: null, screenInfo: info });
    expect(sent).toEqual([]);
    expect(document.querySelector<HTMLElement>('[data-screen-dim]')?.style.opacity).toBe('0.2');
    resetPageShell();
  });

  it('reads sleep hours on the message zone', async () => {
    vi.useFakeTimers({
      now: Date.parse('2026-12-08T16:00:00Z'),
      toFake: ['setTimeout', 'clearTimeout', 'Date'],
    });
    const brightness = {
      modules: [],
      brightness: {
        idleAfterMin: 1,
        sleep: [{ days: [1, 2, 3, 4, 5, 6, 7], from: '22:00', to: '06:00' }],
      },
    };
    const { container, send } = setup();
    await send({
      status: 'ready',
      revision: 1,
      view: null,
      screenInfo: info,
      display: brightness,
      timeZone: 'Asia/Tokyo',
    });
    act(() => void vi.advanceTimersByTime(60_000));
    expect(container.querySelector('[data-testid="mq-sleep"]')).not.toBeNull();
    vi.useRealTimers();
    cleanup();
    const other = setup();
    vi.useFakeTimers({
      now: Date.parse('2026-12-08T10:00:00Z'),
      toFake: ['setTimeout', 'clearTimeout', 'Date'],
    });
    await other.send({
      status: 'ready',
      revision: 1,
      view: null,
      screenInfo: info,
      display: brightness,
    });
    act(() => void vi.advanceTimersByTime(60_000));
    expect(other.container.querySelector('[data-testid="mq-sleep"]')).not.toBeNull();
    vi.useRealTimers();
  });

  it('draws the seal on a verified entry when the door shows the mark', async () => {
    const { container, send } = setup();
    await send({ status: 'accepted', revision: 1, view: okView, screenInfo: info, display });
    expect(container.querySelector('[data-testid="marquee-livecode"]')).not.toBeNull();
  });

  it('seats Buddy for an org with its own logo too (no org is white-label, #1547)', async () => {
    const { container, send } = setup();
    await send({ status: 'ready', revision: 1, view: null, screenInfo: info, display });
    expect(container.querySelector('[data-testid="mq-seat"]')).not.toBeNull();
    await send({
      status: 'ready',
      revision: 2,
      view: null,
      screenInfo: info,
      display,
      branding: { name: 'Rain City Fit', accent: null, logoSha: 'a'.repeat(64) },
    });
    expect(container.querySelector('[data-testid="mq-seat"]')).not.toBeNull();
  });

  it('draws no seal when the door hides the mark, or on a refusal', async () => {
    const { container, send } = setup();
    await send({
      status: 'accepted',
      revision: 1,
      view: okView,
      screenInfo: { ...info, liveCodeMark: false },
    });
    expect(container.querySelector('[data-testid="marquee-livecode"]')).toBeNull();
    await send({
      status: 'rejected',
      revision: 2,
      view: deskView,
      screenInfo: info,
    });
    expect(container.querySelector('[data-testid="marquee-livecode"]')).toBeNull();
  });

  it('keeps showing after a message with unknown keys, and shows the idle modules from settings', async () => {
    const { container, send } = setup();
    await send({
      status: 'ready',
      revision: 1,
      view: null,
      screenInfo: info,
      display,
      future: { x: 1 },
    });
    expect(container.querySelector('.sm-acc')).not.toBeNull();
    expect(container.textContent).toContain('Bags are checked');
    expect(container.querySelector('.sm-acc .sm-title-mark')).not.toBeNull();
  });

  it('draws no modules without settings or with every module off', async () => {
    const { container, send } = setup();
    await send({ status: 'ready', revision: 1, view: null, screenInfo: info });
    expect(container.querySelector('.sm-stack')).toBeNull();
    await send({
      status: 'ready',
      revision: 2,
      view: null,
      screenInfo: info,
      display: { modules: [] },
    });
    expect(container.querySelector('.sm-stack')).toBeNull();
  });
});

describe('Duo customer display', () => {
  // Quarantined: timed out at 10 s in run 47810328368, job coverage-node (2), 2026-12-07. Issue #1511.
  it.skip('shows the welcome Buddy at rest and a verdict for each generic native status update', async () => {
    vi.stubGlobal(
      'matchMedia',
      (query: string) => ({ matches: false, media: query }) as MediaQueryList,
    );
    const bridge = {
      status: 'ready' as const,
      revision: 0,
      onmessage: null as ((event: { data: string }) => void) | null,
    };
    window.PassBookCustomerDisplay = bridge;
    const { container } = render(<CustomerDisplayPage />);
    const screenPage = container.querySelector('[data-testid="duo-customer-display"]');
    expect(screenPage).toHaveAttribute('data-status', 'ready');
    expect(container.querySelector('[data-buddy]')).toHaveAttribute('data-scene', 'wave');
    expect(screen.getByRole('heading', { name: 'Hold up your pass' })).toBeVisible();

    await act(async () => {
      bridge.onmessage?.({ data: JSON.stringify({ status: 'checking', revision: 1 }) });
    });
    await waitFor(() => {
      expect(screenPage).toHaveAttribute('data-status', 'checking');
      expect(screenPage).toHaveTextContent('Checking pass');
    });

    await act(async () => {
      bridge.onmessage?.({ data: JSON.stringify({ status: 'checkedOut', revision: 2 }) });
    });
    await waitFor(() => {
      expect(screenPage).toHaveAttribute('data-status', 'checkedOut');
      expect(screen.getByRole('heading', { name: 'Checked out' })).toBeVisible();
    });

    await act(async () => {
      bridge.onmessage?.({ data: JSON.stringify({ status: 'rejected', revision: 3 }) });
    });
    await waitFor(() => {
      expect(screenPage).toHaveAttribute('data-status', 'rejected');
      expect(screen.getByRole('heading', { name: 'Please see the desk' })).toBeVisible();
    });
  });

  it('plays cues only when the station sound is on', async () => {
    vi.stubGlobal(
      'matchMedia',
      (query: string) => ({ matches: false, media: query }) as MediaQueryList,
    );
    const play = vi.spyOn(sound, 'play').mockImplementation(() => undefined);
    const bridge = {
      status: 'ready' as const,
      revision: 0,
      onmessage: null as ((event: { data: string }) => void) | null,
    };
    window.PassBookCustomerDisplay = bridge;
    render(<CustomerDisplayPage />);
    await act(async () => {
      bridge.onmessage?.({ data: JSON.stringify({ status: 'accepted', revision: 1 }) });
    });
    expect(play).not.toHaveBeenCalled();
    await act(async () => {
      bridge.onmessage?.({
        data: JSON.stringify({ status: 'accepted', revision: 2, sound: true }),
      });
    });
    expect(play).toHaveBeenCalledWith('ok', { screen: true });
    play.mockRestore();
  });

  it('renders only organization branding and falls back when its logo cannot load', () => {
    vi.stubGlobal(
      'matchMedia',
      (query: string) => ({ matches: false, media: query }) as MediaQueryList,
    );
    const bridge = {
      status: 'ready' as const,
      revision: 0,
      branding: {
        name: 'Northwind',
        accent: '#0f766e',
        logoSha: 'a'.repeat(64),
      },
      onmessage: null as ((event: { data: string }) => void) | null,
    };
    window.PassBookCustomerDisplay = bridge;
    const { container } = render(<CustomerDisplayPage />);
    const page = screen.getByTestId('duo-customer-display');
    const logo = screen.getByRole('img', { name: 'Organization logo' });

    expect(screen.getByText('Northwind')).toBeVisible();
    expect(logo).toHaveAttribute('src', `/api/v1/scan/branding/logo?v=${'a'.repeat(64)}`);
    expect(page.style.getPropertyValue('--scan-org-accent')).toBe('#0f766e');
    expect(container).not.toHaveTextContent('Private pass holder');

    fireEvent.error(logo);
    expect(screen.getByText('N')).toBeVisible();

    act(() => {
      bridge.onmessage?.({
        data: JSON.stringify({
          status: 'accepted',
          revision: 1,
          branding: { ...bridge.branding, holder: 'Private pass holder' },
        }),
      });
    });
    expect(screen.getByRole('heading', { name: 'Hold up your pass' })).toBeVisible();
  });

  it('renders no actions and no avatar, and keeps a polite live region', () => {
    window.PassBookCustomerDisplay = { status: 'rejected', revision: 1, onmessage: null };
    const { container } = render(<CustomerDisplayPage />);
    expect(container.querySelector('button, a, img')).toBeNull();
    expect(container.querySelector('[aria-live="polite"]')).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Please see the desk' })).toBeVisible();
  });
});
