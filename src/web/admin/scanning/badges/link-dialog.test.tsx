import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { json, problem, stubFetch } from '@/web/lib/test-utils.tsx';
import { CODE, staffBadge } from './badge-fixtures.ts';
import { LinkBadgeDialog } from './link-dialog.tsx';

vi.mock('@/web/ui/entity-picker.tsx', () => ({
  EntityPicker: ({ onValueChange }: { onValueChange: (id: string) => void }) => (
    <button type="button" onClick={() => onValueChange('pass-1')}>
      Pick pass
    </button>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

const PREVIEW = '/api/v1/scan-staff/staff-1/badges/preview';

function mount(onLinked = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <LinkBadgeDialog
        orgId="o1"
        staffId="staff-1"
        name="Sam K."
        onClose={vi.fn()}
        onLinked={onLinked}
      />
    </QueryClientProvider>,
  );
  return { client, onLinked };
}

describe('LinkBadgeDialog', () => {
  it('shows the masked holder, then links with the shown tags', async () => {
    let sent: unknown;
    stubFetch({
      [PREVIEW]: () => json({ passId: 'pass-1', tags: [], holderEmailMasked: 's•••@n•••.com' }),
      '/api/v1/scan-staff/staff-1/badges': async (_u, init) => {
        sent = JSON.parse(String(init?.body));
        return json({ ...staffBadge(), setupCode: CODE, setupExpiresAt: 2 }, 201);
      },
    });
    const { client, onLinked } = mount();
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: 'Link' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Pick pass' }));
    expect(await screen.findByText('s•••@n•••.com')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Link' }));
    await waitFor(() => expect(onLinked).toHaveBeenCalled());
    expect(sent).toEqual({ passId: 'pass-1', acceptedTags: [] });
    expect(onLinked.mock.calls[0]?.[1]).toEqual({ setupCode: CODE, setupExpiresAt: 2 });
    expect(onLinked.mock.calls[0]?.[0]).not.toHaveProperty('setupCode');
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain(CODE);
  });

  it('blocks a pass with no holder email', async () => {
    stubFetch({ [PREVIEW]: () => json({ passId: 'pass-1', tags: [], holderEmailMasked: null }) });
    mount();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Pick pass' }));
    expect(await screen.findByText(BADGE_SETUP_COPY.noHolder)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Link' })).toBeDisabled();
  });

  it('says why a link was refused', async () => {
    stubFetch({
      [PREVIEW]: () => json({ passId: 'pass-1', tags: [], holderEmailMasked: 's•••@n•••.com' }),
      '/api/v1/scan-staff/staff-1/badges': () =>
        problem(409, 'BADGE_HOLDER_MISMATCH', 'Holder differs.'),
    });
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Pick pass' }));
    await screen.findByText('s•••@n•••.com');
    await user.click(screen.getByRole('button', { name: 'Link' }));
    expect(await screen.findByText(BADGE_SETUP_COPY.holderMismatch)).toBeInTheDocument();
  });
});
