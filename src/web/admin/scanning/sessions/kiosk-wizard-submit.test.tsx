import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultNfcReaderSettings } from '@/shared/contracts/nfc-reader.ts';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, problem, stubFetch } from '@/web/lib/test-utils.tsx';

let entitled: Record<string, boolean> = {};
vi.mock('../plan-gate.ts', () => ({
  APPROVALS_KEY: 'scanning.approvals',
  useEntitled: (_org: string, key: string) => entitled[key] ?? true,
}));
let events: { id: string; templateIds: string[] }[] = [];
vi.mock('../scanner-api.ts', async (original) => ({
  ...(await original<typeof import('../scanner-api.ts')>()),
  useScanEvents: () => ({ data: { items: events } }),
  useEligibleTemplates: () => ({
    isError: false,
    data: {
      pages: [{ items: [{ templateId: 'tpl-1', name: 'Day pass', supportsCheckIn: true }] }],
    },
  }),
}));

import { KioskWizard } from './kiosk-wizard.tsx';
import { managedSession } from './test-fixtures.ts';
import { renderRouted } from './test-router.tsx';

const settings = (walkIn: unknown) => ({
  entries: { pass: true, findMe: false, code: false, walkIn: walkIn !== null, leaving: false },
  findMeKinds: [],
  direction: 'in',
  hours: null,
  staffedHours: null,
  idle: { warnS: 20, resetS: 45 },
  help: { unstaffedText: 'Ask at the desk.' },
  walkIn,
  kioskExitRole: 'desk',
  kioskOverrideRole: 'door',
  network: { cidrs: [] },
  signatureRetentionDays: null,
  nfcReader: defaultNfcReaderSettings('kiosk'),
});
const walk = {
  fields: [
    { key: 'firstName', required: true },
    { key: 'lastName', required: true },
    { key: 'email', required: false },
  ],
  emailHost: true,
  handoff: 'qr',
};
const ids = [
  'gym_front_door',
  'office_lobby',
  'event_entry',
  'museum',
  'coworking',
  'clinic',
  'club',
  'campus',
  'box_office',
] as const;
const presets = ids.map((id, i) => ({
  id,
  label: `Preset ${i + 1}`,
  settings: settings(id === 'event_entry' ? walk : null),
}));

const calls: { method: string; path: string; body: unknown }[] = [];
type Reply = () => Response | Promise<Response>;
function open(
  session: typeof managedSession,
  replies: { patch?: Reply; post?: Reply } = {},
  onClose = () => {},
) {
  calls.length = 0;
  const route = (reply: Reply) => (_url: URL, init?: RequestInit) => {
    calls.push({
      method: init?.method ?? 'GET',
      path: '/devices',
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return reply();
  };
  stubFetch({
    '/api/v1/kiosk-presets': () => json({ items: presets }),
    '/api/v1/scan-agreements': () => json({ items: [], nextCursor: null }),
    '/api/v1/scanning-sessions/session-1/devices': route(
      replies.post ?? (() => json({ id: 'k1', name: 'Door', pairing: null })),
    ),
    '/api/v1/scanning-sessions/session-1': route(
      replies.patch ?? (() => json({ ...session, accepts: null })),
    ),
  });
  return renderRouted(<KioskWizard session={session} onClose={onClose} deviceNames={[]} />);
}

const restricted = { ...managedSession, accepts: { templateIds: ['other'] } } as never;

async function toReview(emailHostOff = false) {
  const user = userEvent.setup();
  const dialog = await screen.findByRole('dialog', { name: 'New kiosk' });
  await user.click(await within(dialog).findByRole('radio', { name: /Preset 3/ }));
  const next = () => user.click(within(dialog).getByRole('button', { name: 'Next' }));
  await next();
  await next();
  await next(); // walk-in
  await user.click(within(dialog).getByRole('combobox', { name: /Pass for new guests/ }));
  await user.click(await screen.findByRole('option', { name: 'Day pass' }));
  if (emailHostOff)
    await user.click(within(dialog).getByRole('switch', { name: 'Email the host' }));
  await next();
  await next();
  await next();
  return { user, dialog };
}
const create = (u: Awaited<ReturnType<typeof toReview>>) =>
  u.user.click(within(u.dialog).getByRole('button', { name: 'Create pairing code' }));

afterEach(() => {
  entitled = {};
  events = [];
  resetModeForTests();
  vi.unstubAllGlobals();
});

describe('KioskWizard submit', () => {
  it('adds the walk-in pass at the session revision, then creates with the walk-in settings', async () => {
    await open(restricted);
    const u = await toReview();
    expect(
      within(u.dialog).getByText('The walk-in pass is added to the session.'),
    ).toBeInTheDocument();
    await create(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]).toMatchObject({
      method: 'PATCH',
      body: { accepts: { templateIds: ['other', 'tpl-1'] }, revision: managedSession.updatedAt },
    });
    expect(calls[1]).toMatchObject({
      method: 'POST',
      body: {
        deviceRole: 'kiosk',
        kiosk: {
          presetId: 'event_entry',
          walkIn: {
            templateId: 'tpl-1',
            handoff: 'qr',
            emailHost: true,
            agreementIds: [],
            fields: [
              { key: 'firstName', required: true },
              { key: 'lastName', required: true },
              { key: 'email', required: false },
            ],
          },
        },
      },
    });
  });

  it('sends emailHost off when the host switch is turned off', async () => {
    await open(restricted);
    const u = await toReview(true);
    expect(within(u.dialog).getByText('Email the host')).toBeInTheDocument();
    await create(u);
    await waitFor(() => expect(calls.at(-1)?.method).toBe('POST'));
    expect(calls.at(-1)?.body).toMatchObject({ kiosk: { walkIn: { emailHost: false } } });
  });

  it('does not patch when the session already lists the pass', async () => {
    await open({ ...managedSession, accepts: { templateIds: ['tpl-1'] } } as never);
    const u = await toReview();
    expect(within(u.dialog).queryByText('The walk-in pass is added to the session.')).toBeNull();
    await create(u);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.method).toBe('POST');
  });

  it('does not patch when an accepted event already admits the pass', async () => {
    events = [{ id: 'e1', templateIds: ['tpl-1'] }];
    await open({ ...managedSession, accepts: { eventId: 'e1' } } as never);
    const u = await toReview();
    await create(u);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.method).toBe('POST');
  });

  it('stops on a revision conflict and asks to try again', async () => {
    await open(restricted, {
      patch: () => problem(409, 'SCANNING_SESSION_CHANGED', 'Reload session settings.'),
    });
    const u = await toReview();
    await create(u);
    expect(await within(u.dialog).findByText('The session changed. Try again.')).toBeVisible();
    expect(calls.map((c) => c.method)).toEqual(['PATCH']);
  });

  it('says the pass was added when the create fails after the patch', async () => {
    await open(restricted, { post: () => problem(503, 'UNAVAILABLE', 'Try again shortly.') });
    const u = await toReview();
    await create(u);
    expect(
      await within(u.dialog).findByText(
        /The pass was added to the session and the kiosk was not created/,
      ),
    ).toBeVisible();
  });

  it('jumps to the walk-in step when the server refuses the pass', async () => {
    await open(restricted, {
      post: () =>
        problem(400, 'KIOSK_WALK_IN_TEMPLATE', 'Choose a pass the session accepts.', [
          { path: 'walkIn.templateId', message: 'Choose a pass the session accepts.' },
        ]),
    });
    const u = await toReview();
    await create(u);
    expect(
      await within(u.dialog).findByRole('heading', { name: 'New guests' }),
    ).toBeInTheDocument();
  });

  it('shows the Not included result on a 402', async () => {
    await open(restricted, {
      post: () =>
        new Response(
          JSON.stringify({
            type: 'about:blank#FEATURE_NOT_INCLUDED',
            title: 'Not included',
            status: 402,
            code: 'FEATURE_NOT_INCLUDED',
            detail: 'Not in your plan.',
            feature: 'scanning.kioskWalkIn',
          }),
          { status: 402, headers: { 'content-type': 'application/problem+json' } },
        ),
    });
    const u = await toReview();
    await create(u);
    expect(await screen.findByText('Not included')).toBeInTheDocument();
  });

  it('sends one create for a double submit', async () => {
    await open(restricted, {
      post: async () => {
        await new Promise((r) => setTimeout(r, 200));
        return json({ id: 'k1', name: 'Door', pairing: null });
      },
    });
    const u = await toReview();
    const button = within(u.dialog).getByRole('button', { name: 'Create pairing code' });
    await u.user.dblClick(button);
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1));
  });

  it('holds Next on Walk-in when the plan lacks it', async () => {
    entitled['scanning.kioskWalkIn'] = false;
    await open(restricted);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New kiosk' });
    await user.click(await within(dialog).findByRole('radio', { name: /Preset 1/ }));
    const next = () => user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await next();
    await next();
    await user.click(within(dialog).getByRole('switch', { name: 'New here' }));
    await next();
    expect(await within(dialog).findByText(/Included from/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Next' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('refuses a name over the server limit', async () => {
    await open(restricted);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New kiosk' });
    await user.click(await within(dialog).findByRole('radio', { name: /Preset 1/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    const name = within(dialog).getByRole('textbox', { name: /Name/ });
    expect(Number(name.getAttribute('maxlength'))).toBe(40);
  });
});
