import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json } from '@/web/lib/test-utils.tsx';
import { calls, renderTags } from '../tags/test-fixtures.tsx';
import { brandFixture, orgBrand } from './fixtures.ts';
import { MovePassesDialog } from './move-passes-dialog.tsx';

afterEach(() => vi.restoreAllMocks());

const brands = [
  orgBrand(),
  brandFixture({ apple: { identityId: 'i1', passTypeIdentifier: 'p', status: 'active' } }),
];
const PREVIEW = '/api/v1/platform/apple/identity-moves/preview';
const show = (from: string, to: string) => {
  const posted: unknown[] = [];
  const view = renderTags(
    <MovePassesDialog
      open
      onOpenChange={() => {}}
      orgId="o1"
      brands={brands}
      from={from}
      to={to}
    />,
    {
      [PREVIEW]: () => json({ toIdentityId: 'i9', passes: 4, registered: 0, holders: 0, kept: {} }),
      '/api/v1/platform/apple/identity-moves': async (_u, init) => {
        posted.push(JSON.parse(String(init?.body)));
        return json({ id: 'op1', state: 'queued' }, 202);
      },
    },
  );
  return { ...view, posted };
};

describe('Move passes dialog', () => {
  it('previews and moves the org scope with brandId org, then null', async () => {
    const { fetchMock, posted } = show('org', 'b1');
    const dialog = await screen.findByRole('dialog', { name: 'Move passes' });
    const btn = await within(dialog).findByRole('button', { name: 'Move 4 passes' });
    await waitFor(() => expect(btn).toBeEnabled());
    const q = new URL(String(calls(fetchMock, 'GET', '/preview')[0]?.[0]), 'http://x').searchParams;
    expect(q.get('brandId')).toBe('org');
    expect(q.get('toBrandId')).toBe('b1');
    await userEvent.setup().click(btn);
    await waitFor(() => expect(posted[0]).toMatchObject({ brandId: null, toBrandId: 'b1' }));
  });

  it('previews a brand scope with its id', async () => {
    const { fetchMock } = show('b1', 'org');
    await screen.findByRole('button', { name: 'Move 4 passes' });
    const q = new URL(String(calls(fetchMock, 'GET', '/preview')[0]?.[0]), 'http://x').searchParams;
    expect(q.get('brandId')).toBe('b1');
    expect(q.get('toBrandId')).toBe('org');
  });
});
