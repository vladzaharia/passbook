import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { groupCode, ONCE_NOTE, RevealPanel } from './reveal-panel.tsx';

// 3:42 PM in Los Angeles.
const AT = Date.UTC(2026, 11, 3, 23, 42);

describe('RevealPanel', () => {
  it('masks a secret until Reveal, and copies it', async () => {
    const user = userEvent.setup();
    render(
      <RevealPanel onceNote values={[{ kind: 'secret', label: 'API key', value: 'pbk_live_7Hq2' }]}>
        <p>Then store it</p>
      </RevealPanel>,
    );
    expect(screen.getByText(ONCE_NOTE)).toBeInTheDocument();
    expect(screen.queryByText('pbk_live_7Hq2')).toBeNull();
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

  it('shows the expiry in the zone it is given', () => {
    render(<RevealPanel values={[]} expiresAt={AT} zone="America/New_York" />);
    expect(screen.getByText(/Expires/)).toHaveTextContent('Expires 6:42 PM');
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
