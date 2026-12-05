import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { groupCode, ONCE_NOTE, RevealPanel } from './reveal-panel.tsx';

// 3:42 PM in Los Angeles.
const AT = Date.UTC(2026, 11, 3, 23, 42);

afterEach(() => {
  vi.useRealTimers();
});

describe('RevealPanel', () => {
  it('masks a secret until Reveal, and copies it', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <RevealPanel onceNote values={[{ kind: 'secret', label: 'API key', value: 'pbk_live_7Hq2' }]}>
        <p>Then store it</p>
      </RevealPanel>,
    );
    expect(screen.getByText(ONCE_NOTE)).toBeInTheDocument();
    expect(container.innerHTML).not.toContain('pbk_live_7Hq2');
    expect(screen.getByText('Hidden')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reveal API key' }));
    expect(screen.getByText('pbk_live_7Hq2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy API key' }));
    expect(await navigator.clipboard.readText()).toBe('pbk_live_7Hq2');
    await user.click(screen.getByRole('button', { name: 'Hide API key' }));
    expect(screen.queryByText('pbk_live_7Hq2')).toBeNull();
    expect(screen.getByText('Then store it')).toBeInTheDocument();
  });

  it('names Copy by copyLabel, and gives one sheen to the first secret', () => {
    const { container } = render(
      <RevealPanel
        values={[
          { kind: 'secret', label: 'Signing secret', value: 'a', copyLabel: 'Copy signing secret' },
          { kind: 'secret', label: 'File key', value: 'b' },
        ]}
      />,
    );
    expect(screen.getByRole('button', { name: 'Copy signing secret' })).toBeInTheDocument();
    expect(container.querySelectorAll('.wl-sheen-once')).toHaveLength(1);
  });

  it('sets a pairing code 5 + 5 with Copy, and the expiry as a clock time', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: AT - 60_000 });
    render(
      <RevealPanel
        values={[{ kind: 'code', label: 'Pairing code', value: 'K7M4Q2WX9D' }]}
        expiresAt={AT}
      />,
    );
    const code = screen.getByRole('img', { name: /^Pairing code/ });
    expect([...code.children].map((c) => c.textContent)).toEqual(['K7M4Q', '2WX9D']);
    expect(screen.getByRole('button', { name: 'Copy pairing code' })).toBeInTheDocument();
    expect(screen.getByText(/Expires/)).toHaveTextContent('Expires 3:42 PM');
    expect(screen.queryByText(ONCE_NOTE)).toBeNull();
  });

  it('shows the expiry in the zone it is given, with the date when it is not today', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: AT - 60_000 });
    const { rerender } = render(<RevealPanel values={[]} expiresAt={AT} zone="America/New_York" />);
    expect(screen.getByText(/Expires/)).toHaveTextContent('Expires 6:42 PM');
    rerender(<RevealPanel values={[]} expiresAt={AT + 86_400_000} zone="America/New_York" />);
    expect(screen.getByText(/Expires/)).toHaveTextContent(/Expires .*Dec.*4.*6:42 PM/);
  });

  it('shows an unmasked secret with Copy and no Reveal, keeping the order it was given', () => {
    render(
      <RevealPanel
        values={[
          { kind: 'secret', label: 'PIN', value: '4821', masked: false },
          { kind: 'secret', label: 'Key', value: 'pbk_live_x' },
        ]}
      />,
    );
    expect(screen.getByText('4821')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reveal PIN' })).toBeNull();
    const copies = screen.getAllByRole('button', { name: /^Copy/ });
    expect(copies).toHaveLength(2);
    expect(copies[0]).toHaveAccessibleName('Copy PIN');
    expect(copies[1]).toHaveAccessibleName('Copy key');
  });

  it('offers a file download beside Copy, and frees the URL on unmount', () => {
    const create = vi.fn(() => 'blob:key');
    const revoke = vi.fn();
    // jsdom has no object URLs.
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    onTestFinished(() => {
      Reflect.deleteProperty(URL, 'createObjectURL');
      Reflect.deleteProperty(URL, 'revokeObjectURL');
    });
    const { unmount } = render(
      <RevealPanel
        values={[{ kind: 'secret', label: 'Private key', value: 'PEM', filename: 'key.pem' }]}
      />,
    );
    const link = screen.getByRole('link', { name: 'Download private key' });
    expect(link).toHaveAttribute('download', 'key.pem');
    expect(link).toHaveAttribute('href', 'blob:key');
    expect(screen.getByRole('button', { name: 'Copy private key' })).toBeInTheDocument();
    unmount();
    expect(revoke).toHaveBeenCalledWith('blob:key');
  });

  it('draws a QR with its label and caption', () => {
    render(
      <RevealPanel
        values={[
          {
            kind: 'qr',
            label: 'Pairing QR',
            value: 'https://passbook.mobile/p',
            caption: 'Scan it',
          },
        ]}
      />,
    );
    expect(screen.getByRole('img', { name: 'Pairing QR' })).toBeInTheDocument();
    expect(screen.getByText('Scan it')).toBeInTheDocument();
  });
});

describe('groupCode', () => {
  it('splits into groups of five or four', () => {
    expect(groupCode('K7M4Q2WX9D')).toEqual(['K7M4Q', '2WX9D']);
    expect(groupCode('ABCDEFGH', 4)).toEqual(['ABCD', 'EFGH']);
  });
});
