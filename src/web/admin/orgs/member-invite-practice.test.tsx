import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COPY } from '@/shared/tours/lessons/invite-a-member/copy.ts';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { setDock } from '@/web/ui/lesson/dock-store.ts';
import { handlers, renderMembers } from './org-access-fixtures.ts';

afterEach(() => {
  act(() => {
    setDock({ active: null, step: null });
    resetModeForTests();
  });
  vi.restoreAllMocks();
});

async function openPractice(mode: 'test' | 'live' = 'test') {
  act(() => setMode(mode));
  act(() => setDock({ active: 'invite-a-member', step: { n: 1, of: 6, title: 'Open' } }));
  await renderMembers({ handlers: handlers() });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Invite member' }));
  const dialog = await screen.findByRole('dialog', { name: 'Invite member' });
  return { user, dialog };
}
const next = (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) =>
  user.click(within(dialog).getByRole('button', { name: /^(Next|Review)$/ }));

describe('Invite wizard during the invite-a-member lesson', () => {
  it('prefills the practice address and moves on to access', async () => {
    const { user, dialog } = await openPractice();
    expect(within(dialog).getByText(COPY.email)).toBeInTheDocument();
    expect(document.querySelector('[data-tour="mb-invite"]')).not.toBeNull();
    expect(dialog.querySelector('[data-tour="mb-email"]')).not.toBeNull();
    await next(user, dialog);
    expect(dialog.querySelector('[data-tour="mb-role"]')).not.toBeNull();
    expect(within(dialog).queryByText(COPY.invite.onlyOne)).not.toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: 'Designer' })).toBeInTheDocument();
  });

  it('blocks another address with the reason', async () => {
    const { user, dialog } = await openPractice();
    await user.click(
      within(dialog).getByRole('button', { name: new RegExp(`remove ${COPY.email}`, 'i') }),
    );
    await user.type(within(dialog).getByLabelText('Emails'), 'someone@corp.test{Enter}');
    await next(user, dialog);
    expect(await within(dialog).findByText(COPY.invite.onlyOne)).toBeInTheDocument();
    expect(within(dialog).queryByRole('checkbox', { name: 'Designer' })).not.toBeInTheDocument();
  });

  it('blocks several addresses with the reason', async () => {
    const { user, dialog } = await openPractice();
    await user.type(within(dialog).getByLabelText('Emails'), 'b@example.com{Enter}');
    await next(user, dialog);
    expect(await within(dialog).findByText(COPY.invite.onlyOne)).toBeInTheDocument();
    expect(within(dialog).queryByRole('checkbox', { name: 'Designer' })).not.toBeInTheDocument();
  });

  it('refuses to send outside Test, with the reason', async () => {
    const { user, dialog } = await openPractice('live');
    await next(user, dialog);
    expect(await within(dialog).findByText(COPY.invite.needsTest)).toBeInTheDocument();
    expect(within(dialog).queryByRole('checkbox', { name: 'Designer' })).not.toBeInTheDocument();
  });
});
