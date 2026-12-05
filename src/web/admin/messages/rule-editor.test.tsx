import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { ORG, templateDetail, templateSummary } from '../passes/test-fixtures.ts';

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

const SCHEMA = {
  type: 'object',
  properties: {
    message: { type: 'string', 'x-label': 'Message' },
    expiresOn: { type: 'string', format: 'date', 'x-label': 'Expires on' },
    tier: { type: 'string', enum: ['gold', 'silver'], 'x-order': 3 },
  },
};
const DETAIL = templateDetail({
  inputSchema: SCHEMA,
  manifest: { inputs: SCHEMA, messaging: { input: 'message' } },
});
const RULE = {
  id: 'r1',
  orgId: 'org1',
  mode: 'live',
  name: 'Renewal',
  templateIds: ['tpl1'],
  anchor: { kind: 'input', input: 'expiresOn' },
  offset: { amount: 7, unit: 'day', when: 'before' },
  yearly: false,
  sendAt: '10:00',
  timeZone: 'Europe/London',
  message: 'Your card ends in 7 days.',
  clearAfter: 604_800_000,
  on: true,
  state: 'on',
  pausedCode: null,
  nextCheckAt: null,
  sent: 4,
  skipped: 0,
  createdAt: 1,
  updatedAt: 1,
  version: 2,
};

const PREVIEW = { days: [{ date: '2026-12-03', count: 4 }], total: 4, atLimit: 0 };

function setup(refuse?: () => Response, preview: () => Response = () => json(PREVIEW)) {
  const saved: unknown[] = [];
  let listed = RULE;
  renderApp('/admin/messages?orgId=org1', {
    session: 'admin',
    memberships: [membershipFixture(ORG.id, { orgName: ORG.name, orgSlug: ORG.slug })],
    selectedOrg: ORG.id,
    handlers: {
      '/api/v1/orgs': () => json({ items: [ORG], nextCursor: null }),
      '/api/v1/broadcasts': () => json({ items: [], nextCursor: null }),
      '/api/v1/templates': () => json({ items: [templateSummary()], nextCursor: null }),
      '/api/v1/templates/tpl1': () => json(DETAIL),
      '/api/v1/message-rules': () => json({ items: [listed], nextCursor: null }),
      '/api/v1/message-rules/preview': preview,
      '/api/v1/message-rules/r1': (_u, init) => {
        saved.push(JSON.parse(String(init?.body)));
        const refused = refuse?.();
        if (refused) {
          listed = { ...RULE, version: 3, message: 'Theirs.' };
          return refused;
        }
        return json({ ...RULE, version: 4 });
      },
    },
  });
  return saved;
}

async function openEditor() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Actions for Renewal' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
  return { user, dialog: await screen.findByRole('dialog') };
}

describe('Automatic message editor', () => {
  it('saves only after a change and reaches any step from the rail', async () => {
    const saved = setup();
    const { user, dialog } = await openEditor();
    const save = within(dialog).getByRole('button', { name: 'Save' });
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(within(dialog).getByText('No changes.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /^Message/ }));
    const text = await within(dialog).findByRole('textbox', { name: /Text/ });
    await user.type(text, ' Bring it.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ message: 'Your card ends in 7 days. Bring it.', version: 2 });
  });

  it('shows each choice in a band and who is due on the review step', async () => {
    setup();
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: /^Review/ }));
    expect(
      await within(dialog).findByRole('heading', { name: 'Check and save' }),
    ).toBeInTheDocument();
    for (const band of ['Passes', 'When', 'Message', 'Due now'])
      expect(within(dialog).getByRole('region', { name: band })).toBeInTheDocument();
    expect(
      within(within(dialog).getByRole('region', { name: 'When' })).getByText(
        '7 days before Expires on at 10:00',
      ),
    ).toBeInTheDocument();
    expect(await within(dialog).findByText('4 passes due in 14 days')).toBeInTheDocument();
    expect(within(dialog).queryByText('Next 14 days: 4 passes')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Show' }));
    expect(await within(dialog).findByText('Next 14 days: 4 passes')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Edit message' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Edit due now' })).toBeNull();
  });

  it('keeps the 14-day total and the org zone in an edit', async () => {
    setup(undefined, () =>
      json({
        days: [
          { date: '2026-12-03', count: 2 },
          { date: '2026-12-05', count: 3 },
        ],
        total: 5,
        atLimit: 1,
      }),
    );
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: /^Review/ }));
    expect(await within(dialog).findByText('5 passes due in 14 days')).toBeInTheDocument();
    expect(within(dialog).getByText(/It checks daily at 10:00 London/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/UTC/)).toBeNull();
  });

  it('reads as a save in edit mode, with no line about today', async () => {
    setup();
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: /^Review/ }));
    expect(
      await within(dialog).findByRole('heading', { name: 'Check and save' }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/get it|gets it/)).toBeNull();
    expect(within(dialog).getByText(/It checks daily/)).toBeInTheDocument();
  });

  it('shows a failed count in the due row', async () => {
    setup(undefined, () =>
      json(
        { type: 'about:blank', status: 500, code: 'internal', title: 'Error', detail: 'Down' },
        500,
      ),
    );
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: /^Review/ }));
    expect(await within(dialog).findByText('Could not count who is due')).toBeInTheDocument();
    expect(within(dialog).queryByText('Counting who is due')).toBeNull();
  });

  it('counts again after Try again', async () => {
    let calls = 0;
    setup(undefined, () => {
      calls += 1;
      return calls === 1
        ? json(
            { type: 'about:blank', status: 500, code: 'internal', title: 'Error', detail: 'Down' },
            500,
          )
        : json(PREVIEW);
    });
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: /^Review/ }));
    await user.click(await within(dialog).findByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByText('4 passes due in 14 days')).toBeInTheDocument();
    expect(within(dialog).queryByText('Could not count who is due')).toBeNull();
  });

  it('links Show to the days it opens', async () => {
    setup();
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: /^Review/ }));
    const show = await within(dialog).findByRole('button', { name: 'Show' });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    await user.click(show);
    const hide = within(dialog).getByRole('button', { name: 'Hide' });
    expect(hide).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(hide.getAttribute('aria-controls') ?? '')).toBeVisible();
  });

  it('summarises passes, when and message in the rail', async () => {
    setup();
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: /^Message/ }));
    const rail = (name: string) =>
      within(dialog).getByRole('button', { name: new RegExp(`^${name}`) });
    await waitFor(() => expect(rail('Passes')).toHaveTextContent('Copper card'));
    expect(rail('When')).toHaveTextContent('7 days before Expires on at 10:00');
    await user.click(rail('When'));
    expect(rail('Message')).toHaveTextContent('Your card ends in 7 days.');
  });

  it('picks the trigger from tiles', async () => {
    const saved = setup();
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: /^When/ }));
    const days = within(dialog).getByRole('radio', { name: 'days' });
    expect(days).toBeChecked();
    expect(within(dialog).getByRole('radio', { name: 'hours' })).toBeDisabled();
    const after = await within(dialog).findByRole('radio', { name: 'After a date' });
    await user.click(after);
    expect(after).toBeChecked();
    expect(within(dialog).getByRole('combobox', { name: 'Counting from' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: 'After last visit' }));
    expect(within(dialog).queryByRole('combobox', { name: 'Counting from' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({
      anchor: { kind: 'lastScan' },
      offset: { unit: 'day', when: 'after' },
    });
  });

  it('takes a refused field back to its step', async () => {
    setup(() =>
      json(
        {
          type: 'about:blank',
          status: 422,
          code: 'validation_failed',
          title: 'Invalid',
          detail: 'Invalid',
          issues: [{ path: 'message', message: 'Too long for a lock screen.' }],
        },
        422,
      ),
    );
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: /^Review/ }));
    const name = within(dialog).getByRole('button', { name: 'Edit passes' });
    await user.click(name);
    await user.type(await within(dialog).findByRole('textbox', { name: /Name/ }), ' 2');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Too long for a lock screen.')).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: /Text/ })).toBeInTheDocument();
  });

  it('says a stale save in the notice and reloads in place', async () => {
    const saved = setup(() =>
      json(
        {
          type: 'about:blank',
          status: 409,
          code: 'RULE_VERSION',
          title: 'Conflict',
          detail: 'Someone else changed this. Reload and try again.',
        },
        409,
      ),
    );
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: /^Message/ }));
    await user.type(await within(dialog).findByRole('textbox', { name: /Text/ }), ' Bring it.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Someone else saved this message.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('alert')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Reload' }));
    await waitFor(() =>
      expect(within(dialog).queryByText('Someone else saved this message.')).toBeNull(),
    );
    const text = within(dialog).getByRole('textbox', { name: /Text/ });
    expect(text).toHaveValue('Theirs.');
    await user.type(text, ' Ok.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1]).toMatchObject({ message: 'Theirs. Ok.', version: 3 });
  });
});
