import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetTokens, workbenchToken } from '../host/token.ts';
import { SandboxKeyBanner } from './moments.tsx';

const mint = vi.hoisted(() => vi.fn());
vi.mock('../console/sandbox-actions.ts', () => ({ mintKey: mint }));

afterEach(() => {
  forgetTokens();
  vi.unstubAllGlobals();
  mint.mockReset();
});

async function refused() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        { type: 'about:blank', title: 'Conflict', status: 409, code: 'SANDBOX_KEY_MISSING' },
        { status: 409, headers: { 'content-type': 'application/problem+json' } },
      ),
    ),
  );
  await act(async () => {
    await workbenchToken('sbx', 'csrf').catch(() => undefined);
  });
}

const view = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SandboxKeyBanner orgId="sbx" csrf="csrf" />
    </QueryClientProvider>,
  );

describe('the sandbox key banner', () => {
  it('shows nothing until a mint is refused', () => {
    const { container } = view();
    expect(container).toBeEmptyDOMElement();
  });

  it('makes a key and shows the secret once', async () => {
    mint.mockResolvedValue('pbp_test_secret');
    view();
    await refused();
    await userEvent.click(await screen.findByRole('button', { name: 'Make a key' }));
    expect(await screen.findByText(/pbp_test_secret/)).toBeInTheDocument();
    expect(mint).toHaveBeenCalledWith('csrf');
  });

  it('offers Roll when a usable key already exists', async () => {
    mint.mockResolvedValue(null);
    view();
    await refused();
    await userEvent.click(await screen.findByRole('button', { name: 'Make a key' }));
    expect(await screen.findByRole('link', { name: 'Roll' })).toBeInTheDocument();
  });
});

describe('the secret after Make a key', () => {
  it('is shown once with Copy, dismissed, and gone for good', async () => {
    mint.mockResolvedValue('pbp_test_secret');
    const ui = view();
    await refused();
    await userEvent.click(await screen.findByRole('button', { name: 'Make a key' }));
    expect(await screen.findByText('pbp_test_secret')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy key' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make a key' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('pbp_test_secret')).toBeNull();
    // A remount never brings it back, and no Make button either: the key is made.
    ui.unmount();
    view();
    expect(screen.queryByText('pbp_test_secret')).toBeNull();
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('a refusal in flight when the key was made does not undo it', async () => {
    mint.mockResolvedValue('pbp_test_secret');
    view();
    await refused();
    await userEvent.click(await screen.findByRole('button', { name: 'Make a key' }));
    await screen.findByText('pbp_test_secret');
    await refused();
    expect(screen.getByText('pbp_test_secret')).toBeInTheDocument();
  });
});
