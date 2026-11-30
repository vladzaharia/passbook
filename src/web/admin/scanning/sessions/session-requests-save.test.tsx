import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, problem, stubFetch } from '@/web/lib/test-utils.tsx';

vi.mock('@/web/lib/org-filter.tsx', async (orig) => ({
  ...(await orig<typeof import('@/web/lib/org-filter.tsx')>()),
  useOrgScope: () => ({
    isLoading: false,
    isError: false,
    orgId: 'o1',
    membership: { orgId: 'o1', revokedAt: null, capabilities: ['scanning:manage'] },
  }),
}));

let entitled = true;
vi.mock('../plan-gate.ts', () => ({
  APPROVALS_KEY: 'scanning.approvals',
  useEntitled: () => entitled,
}));

import { type SessionDraft, sessionDraft } from './draft.ts';
import { SessionRulesDialog } from './session-dialog.tsx';
import { SessionFields } from './session-fields.tsx';
import { managedSession } from './test-fixtures.ts';
import { renderRouted } from './test-router.tsx';

afterEach(() => {
  entitled = true;
  resetModeForTests();
  vi.unstubAllGlobals();
});

async function renderRules(patch: (url: URL, init?: RequestInit) => Response) {
  const writes: Record<string, unknown>[] = [];
  const onClose = vi.fn();
  stubFetch({
    '/api/v1/scanning-sessions/session-1': (url, init) => {
      writes.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return patch(url, init);
    },
  });
  await renderRouted(<SessionRulesDialog session={managedSession} onClose={onClose} />);
  return { writes, onClose };
}

describe('session rules save with remoteApprovals', () => {
  it('sends remoteApprovals next to the loaded revision', async () => {
    const { writes, onClose } = await renderRules(() => json(managedSession));
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Session rules' });
    await user.click(within(dialog).getByRole('button', { name: /Requests/ }));
    await user.click(
      await within(dialog).findByRole('switch', { name: 'Approve from the session' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writes[0]).toMatchObject({
      remoteApprovals: true,
      revision: managedSession.updatedAt,
    });
  });
  it('keeps the dialog open and offers a reload on SCANNING_SESSION_CHANGED', async () => {
    const { writes, onClose } = await renderRules(() =>
      problem(409, 'SCANNING_SESSION_CHANGED', 'Reload session settings.'),
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Session rules' });
    await user.click(within(dialog).getByRole('button', { name: /Requests/ }));
    await user.click(
      await within(dialog).findByRole('switch', { name: 'Approve from the session' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('button', { name: 'Reload settings' })).toBeVisible();
    expect(writes[0]).toMatchObject({ remoteApprovals: true, revision: managedSession.updatedAt });
    expect(onClose).not.toHaveBeenCalled();
  });
});

let latest: SessionDraft;
function Step() {
  const [draft, setDraft] = useState(() => sessionDraft(managedSession));
  latest = draft;
  return (
    <SessionFields draft={draft} set={(p) => setDraft((d) => ({ ...d, ...p }))} step="requests" />
  );
}

describe('Requests step plan gating', () => {
  it('keeps every field visible and opens Included from only for a gated switch', async () => {
    entitled = false;
    const user = userEvent.setup();
    await renderRouted(<Step />);
    expect(screen.getByText('5 min')).toBeInTheDocument();
    expect(screen.queryByText(/Included from/)).toBeNull();
    const photos = screen.getByRole('switch', { name: 'Photos' });
    const before = latest.showPhoto;
    await user.click(photos);
    expect(latest.showPhoto).toBe(!before);
    expect(screen.queryByText(/Included from/)).toBeNull();
    await user.click(screen.getByRole('switch', { name: 'Desk may approve' }));
    expect(await screen.findByText(/Included from/)).toBeInTheDocument();
    expect(latest.approvals).not.toBe('desk');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('switch', { name: 'Approve from the session' })).toBeInTheDocument();
  });
  it('does not show Included from when the plan has the feature', async () => {
    const user = userEvent.setup();
    await renderRouted(<Step />);
    await user.click(screen.getByRole('switch', { name: 'Desk may approve' }));
    expect(screen.queryByText(/Included from/)).toBeNull();
    expect(latest.approvals).toBe('desk');
  });
});
