import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { agreementsApi, northwind, version, waiver } from './test-fixtures.ts';

afterEach(() => resetModeForTests());

const open = (handlers: Record<string, (url: URL, init?: RequestInit) => Response>, id = 'a1') =>
  renderApp(`/admin/o/o1/scanning/agreements/${id}`, {
    session: 'admin',
    memberships: [northwind],
    selectedOrg: 'o1',
    handlers,
  });

const draftState = () => ({
  agreements: [waiver({ current: version(3) })],
  versions: [version(4, { publishedAt: null, body: 'New words' }), version(3), version(2)],
});

describe('Agreement page', () => {
  it('opens a published version read-only with a way to start the next one', async () => {
    const api = agreementsApi();
    await open(api.handlers);
    expect(await screen.findByRole('heading', { name: 'Guest waiver', level: 1 })).toBeVisible();
    expect(screen.getByLabelText(/Text/)).toBeDisabled();
    expect(screen.getByText(/Published versions cannot be changed/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
    const list = screen.getByRole('list', { name: 'Versions' });
    expect(within(list).getByText('Version 3')).toBeVisible();
    expect(within(list).getByText('Live')).toBeVisible();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'New version' }));
    await waitFor(() =>
      expect(api.calls).toContainEqual({
        path: '/api/v1/scan-agreements/a1/versions',
        method: 'POST',
        body: { title: 'Guest waiver', body: 'Terms 3', requiresReaccept: false },
      }),
    );
    expect(await screen.findByRole('button', { name: 'Publish version 4' })).toBeVisible();
    expect(screen.getByLabelText(/Text/)).toBeEnabled();
  });

  it('edits the draft and saves it', async () => {
    const api = agreementsApi(draftState());
    await open(api.handlers);
    const text = await screen.findByLabelText(/Text/);
    expect(text).toHaveValue('New words');
    const user = userEvent.setup();
    await user.clear(text);
    await user.type(text, 'Better words');
    await user.click(screen.getByRole('radio', { name: 'Out of date' }));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(api.calls).toContainEqual({
        path: '/api/v1/scan-agreements/a1/versions/4',
        method: 'PATCH',
        body: { title: 'Guest waiver', body: 'Better words', requiresReaccept: true },
      }),
    );
    expect(await screen.findByText('Draft saved')).toBeVisible();
    expect(api.calls.filter((c) => c.path === '/api/v1/scan-agreements/a1')).toEqual([]);
  });

  it('keeps Minors and the agreement title out of the draft editor', async () => {
    await open(agreementsApi(draftState()).handlers);
    await screen.findByLabelText(/Text/);
    expect(screen.queryByRole('radio', { name: 'Guardian signs' })).toBeNull();
  });

  it('changes title and minors in Settings, after a confirm that says kiosks use it now', async () => {
    const api = agreementsApi(draftState());
    await open(api.handlers);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    await user.click(within(dialog).getByRole('radio', { name: 'Guardian signs' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(confirm).toHaveTextContent('Kiosks use the change now');
    expect(api.calls).toEqual([]);
    await user.click(within(confirm).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.calls).toEqual([
        {
          path: '/api/v1/scan-agreements/a1',
          method: 'PATCH',
          body: { title: 'Guest waiver', minors: 'guardian' },
        },
      ]),
    );
  });

  it('hides the re-accept control on version 1 and shows it from version 2', async () => {
    const one = agreementsApi({
      agreements: [waiver({ current: null })],
      versions: [version(1, { publishedAt: null })],
    });
    const first = await open(one.handlers);
    await screen.findByLabelText(/Text/);
    expect(screen.queryByText('Earlier signatures')).toBeNull();
    first.unmount();
    await open(agreementsApi(draftState()).handlers);
    expect(await screen.findByText('Earlier signatures')).toBeVisible();
  });

  it('does not stay dirty after a save when the text ends in a newline', async () => {
    const api = agreementsApi(draftState());
    await open(api.handlers);
    const user = userEvent.setup();
    const text = await screen.findByLabelText(/Text/);
    await user.type(text, '!{Enter}');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(api.calls).toContainEqual({
        path: '/api/v1/scan-agreements/a1/versions/4',
        method: 'PATCH',
        body: { title: 'Guest waiver', body: 'New words!', requiresReaccept: false },
      }),
    );
    await screen.findByText('Draft saved');
    await user.click(screen.getByRole('button', { name: 'Publish version 4' }));
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    await waitFor(() =>
      expect(api.calls.map((c) => c.method + c.path.split('a1')[1])).toEqual([
        'PATCH/versions/4',
        'POST/versions/4/publish',
      ]),
    );
  });

  it('offers version 1, never version 0, when the agreement has no version', async () => {
    await open(agreementsApi({ agreements: [waiver({ current: null })], versions: [] }).handlers);
    expect(await screen.findByRole('button', { name: 'Publish version 1' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /version 0/ })).toBeNull();
  });

  it('shows a member without scanning:manage the words, with no form and no actions', async () => {
    const api = agreementsApi(draftState());
    await renderApp('/admin/o/o1/scanning/agreements/a1', {
      session: 'admin',
      memberships: [membershipFixture('o1', { capabilities: ['org:read', 'scanning:read'] })],
      selectedOrg: 'o1',
      handlers: api.handlers,
    });
    expect(await screen.findByText('New words')).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    for (const name of ['Save draft', 'Settings', /Publish version/, 'New version', 'Restore']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('confirms a publish with the immutability warning, then locks the version', async () => {
    const api = agreementsApi(draftState());
    await open(api.handlers);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Publish version 4' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Publish Guest waiver version 4?',
    });
    expect(dialog).toHaveTextContent('cannot be changed afterwards');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.calls).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Publish version 4' }));
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    await waitFor(() =>
      expect(api.calls).toContainEqual({
        path: '/api/v1/scan-agreements/a1/versions/4/publish',
        method: 'POST',
      }),
    );
    await waitFor(() => expect(screen.getByLabelText(/Text/)).toBeDisabled());
    expect(screen.queryByRole('button', { name: /Publish version/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'New version' })).toBeVisible();
  });

  it('saves edits before publishing', async () => {
    const api = agreementsApi(draftState());
    await open(api.handlers);
    const user = userEvent.setup();
    const text = await screen.findByLabelText(/Text/);
    await user.type(text, '!');
    await user.click(screen.getByRole('button', { name: 'Publish version 4' }));
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    await waitFor(() =>
      expect(api.calls.map((c) => c.method + c.path.split('a1')[1])).toEqual([
        'PATCH/versions/4',
        'POST/versions/4/publish',
      ]),
    );
  });

  it('opens an earlier published version from the list', async () => {
    const api = agreementsApi(draftState());
    await open(api.handlers);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Version 2/ }));
    expect(await screen.findByLabelText(/Text/)).toHaveValue('Terms 2');
    expect(screen.getByLabelText(/Text/)).toBeDisabled();
  });

  it('refuses an empty title or text before sending', async () => {
    const api = agreementsApi(draftState());
    await open(api.handlers);
    const user = userEvent.setup();
    await user.clear(await screen.findByLabelText(/Text/));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Enter the text.')).toBeVisible();
    expect(api.calls).toEqual([]);
  });

  it('shows the server refusal on a save', async () => {
    const api = agreementsApi(draftState());
    api.handlers['/api/v1/scan-agreements/a1/versions/4'] = () =>
      problem(409, 'AGREEMENT_VERSION_PUBLISHED', 'That version was published elsewhere.');
    await open(api.handlers);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/Text/), '!');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('That version was published elsewhere.')).toBeVisible();
  });

  it('is read-only when archived and offers Restore', async () => {
    const api = agreementsApi({ agreements: [waiver({ archivedAt: 5 })] });
    await open(api.handlers);
    expect(await screen.findByText(/Archived. Restore it to edit/)).toBeVisible();
    expect(screen.getByLabelText(/Text/)).toBeDisabled();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() =>
      expect(api.calls).toContainEqual({
        path: '/api/v1/scan-agreements/a1',
        method: 'PATCH',
        body: { archived: false },
      }),
    );
  });

  it('shows not found for an unknown agreement', async () => {
    const api = agreementsApi();
    api.handlers['/api/v1/scan-agreements/gone'] = () => problem(404, 'NOT_FOUND', 'No agreement.');
    api.handlers['/api/v1/scan-agreements/gone/versions'] = () =>
      problem(404, 'NOT_FOUND', 'No agreement.');
    await open(api.handlers, 'gone');
    expect(await screen.findByText(/Agreement not found|not found/i)).toBeVisible();
  });

  it('shows Included from Backstage when the plan lacks it, and works in Test mode', async () => {
    const lacking = {
      '/api/v1/orgs/o1/entitlements': () =>
        json({ orgId: 'o1', preset: 'pro', label: 'Season Pass', items: [], usage: {} }),
    };
    const api = agreementsApi();
    const first = await open({ ...api.handlers, ...lacking });
    expect(await screen.findByText(/Included from Backstage/)).toBeVisible();
    expect(screen.getByText('Walk-ins sign your agreements and waivers.')).toBeVisible();
    first.unmount();
    setMode('test');
    await open({ ...api.handlers, ...lacking });
    expect(await screen.findByRole('heading', { name: 'Guest waiver', level: 1 })).toBeVisible();
  });

  it('draws the breadcrumbs without duplicate keys', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open(agreementsApi().handlers);
    await screen.findByRole('heading', { name: 'Guest waiver', level: 1 });
    expect(error.mock.calls.flat().join(' ')).not.toMatch(/same key/);
    error.mockRestore();
  });

  it('has one title: the editor has none and saves under the agreement title', async () => {
    const api = agreementsApi({
      agreements: [waiver({ title: 'Renamed waiver', current: version(3) })],
      versions: [version(4, { publishedAt: null }), version(3)],
    });
    await open(api.handlers);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/Text/), '!');
    expect(screen.queryByLabelText(/Title/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(api.calls).toContainEqual({
        path: '/api/v1/scan-agreements/a1/versions/4',
        method: 'PATCH',
        body: expect.objectContaining({ title: 'Renamed waiver' }),
      }),
    );
  });

  it('saves Settings with no confirm while no version is published', async () => {
    const api = agreementsApi({
      agreements: [waiver({ current: null })],
      versions: [version(1, { publishedAt: null })],
    });
    await open(api.handlers);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    await user.click(within(dialog).getByRole('radio', { name: 'Guardian signs' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.calls).toEqual([
        {
          path: '/api/v1/scan-agreements/a1',
          method: 'PATCH',
          body: { title: 'Guest waiver', minors: 'guardian' },
        },
      ]),
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('marks an unpublished version as Draft for a member too', async () => {
    await renderApp('/admin/o/o1/scanning/agreements/a1', {
      session: 'admin',
      memberships: [membershipFixture('o1', { capabilities: ['org:read', 'scanning:read'] })],
      selectedOrg: 'o1',
      handlers: agreementsApi(draftState()).handlers,
    });
    const heading = await screen.findByRole('heading', { name: 'Version 4' });
    expect(within(heading.parentElement as HTMLElement).getByText('Draft')).toBeVisible();
  });
});
