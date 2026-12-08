import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MODULE_COPY } from '@/shared/copy/scan-practice-modules.ts';
import { json, problem, stubFetch } from '@/web/lib/test-utils.tsx';
import { PrintKitWizard } from './print-kit-wizard.tsx';
import { renderRouted } from './test-router.tsx';

afterEach(() => vi.unstubAllGlobals());

const controls = {
  pieces: ['door_guide', 'kiosk_card'],
  stations: { door: 1 },
  cards: { scanner: 1 },
  paper: 'letter',
  cardStock: 'badge_insert',
  cover: 'panel',
  size: 'standard',
  motif: 'none',
};

async function open(facts: { signals: string[]; lobby: boolean } | 'fail') {
  stubFetch({
    '/api/v1/scanning-sessions/s1/training-setup': (url) =>
      url.searchParams.get('facts')
        ? facts === 'fail'
          ? problem(500, 'internal', 'Failed.')
          : json({ setup: null, controls, currentEdition: null, facts })
        : json({ setup: null, controls, currentEdition: null }),
  });
  await renderRouted(
    <PrintKitWizard
      session={{ id: 's1', orgId: 'o1' }}
      requirePractice="offer"
      onClose={() => {}}
    />,
  );
  const user = userEvent.setup();
  const dialog = await screen.findByRole('dialog', { name: 'Print staff kit' });
  return { user, dialog };
}

const next = (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) =>
  user.click(within(dialog).getByRole('button', { name: 'Next' }));

describe('Print staff kit wizard', () => {
  it('offers the saved Lobby card only when a Lobby is paired', async () => {
    const { dialog } = await open({ signals: [], lobby: true });
    const box = await within(dialog).findByRole('checkbox', { name: 'Lobby card' });
    expect(box).toBeChecked();
  });

  it('drops a saved Lobby card without a Lobby', async () => {
    const { dialog } = await open({ signals: [], lobby: false });
    await waitFor(() =>
      expect(within(dialog).getByRole('checkbox', { name: 'Door guide' })).toBeEnabled(),
    );
    expect(within(dialog).queryByRole('checkbox', { name: 'Lobby card' })).toBeNull();
  });

  it('treats Lobby as off when facts fail', async () => {
    const { dialog } = await open('fail');
    await waitFor(() =>
      expect(within(dialog).getByRole('checkbox', { name: 'Door guide' })).toBeEnabled(),
    );
    expect(within(dialog).queryByRole('checkbox', { name: 'Lobby card' })).toBeNull();
  });

  it('shows an unsupported module off with its reason and a Set up link', async () => {
    const { user, dialog } = await open({ signals: [], lobby: true });
    await within(dialog).findByRole('checkbox', { name: 'Lobby card' });
    await next(user, dialog);
    expect(await within(dialog).findByText(MODULE_COPY.groups.needs)).toBeInTheDocument();
    expect(within(dialog).getAllByRole('link', { name: 'Set up' }).length).toBeGreaterThan(0);
    expect(within(dialog).getByRole('switch', { name: MODULE_COPY.groups.name })).toBeDisabled();
  });

  it('counts lines and the longest line as the text is typed', async () => {
    const { user, dialog } = await open({ signals: [], lobby: true });
    await within(dialog).findByRole('checkbox', { name: 'Lobby card' });
    await next(user, dialog);
    await next(user, dialog);
    const rules = await within(dialog).findByRole('textbox', { name: /House rules/ });
    expect(rules).toHaveAccessibleDescription(/0\/6 lines/);
    await user.type(rules, 'abc{Enter}de');
    expect(rules).toHaveAccessibleDescription(/2\/6 lines · longest 3\/80/);
  });
});
