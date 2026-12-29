import { expect, test } from '@playwright/test';
import type { GuestAllowancePage } from '../src/shared/contracts/scan-guest-allowances.ts';
import type { IncludedGuest } from '../src/shared/contracts/scan-guest-visit.ts';
import { GENERIC_BLUEPRINT, recentAdminApi, uid } from './helpers/api.ts';
import { deviceCall, uuidv7 } from './helpers/bl20.ts';
import { cloneEdited, issue } from './helpers/kiosk.ts';
import { testBarcode } from './helpers/profile-desk.ts';
import { admissions, openDesk, participant, selectParty } from './helpers/profile-party.ts';
import { hardwareCode } from './helpers/scan-input.ts';
import { readSeed } from './helpers/seed.ts';
import { TEST } from './helpers/wallets.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

for (const scenario of [
  'admitted',
  'lost response',
  'capacity taken',
  'ticket transfer',
  'guest withdrew',
] as const) {
  test(`Test member, included guest and separate ticket • ${scenario}`, async ({
    browser,
    page,
  }) => {
    const admin = await recentAdminApi();
    const guestContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const { org } = readSeed();
    try {
      const template = await cloneEdited(
        admin,
        org.id,
        GENERIC_BLUEPRINT,
        uid('Membership'),
        (manifest) => {
          for (const binding of manifest.bindings) {
            if (binding.to?.barcode === '*' && binding.to.prop === 'altText')
              binding.value = 'Member code';
          }
          // A static desk lookup would block transfer after the ticket was issued.
          if ('lookup' in manifest.scan) delete manifest.scan.lookup;
          manifest.scan = {
            ...manifest.scan,
            actions: [
              {
                id: scenario === 'admitted' ? 'enter' : 'check_in',
                kind: 'check_in',
                label: 'Check in',
              },
            ],
          };
        },
        'test',
      );
      const member = await participant(page, admin, org.id, template);
      const guest = await participant(await guestContext.newPage(), admin, org.id, template);
      const now = Date.now();
      const event = await admin.send(
        'POST',
        '/api/v1/scan-events',
        {
          orgId: org.id,
          name: uid('Party event'),
          templateIds: [template.id],
          timeZone: 'UTC',
          opensAt: now - 60_000,
          closesAt: now + 3_600_000,
          reentry: false,
          capacity: 3,
          hardLimit: true,
          unitAdmission: { arrivals: 3 },
        },
        TEST,
      );
      const path = `/api/v1/scan-events/${event.id}`;
      const allowancePath = `${path}/guest-allowances`;
      const { eventRevision } = await admin.send<GuestAllowancePage>(
        'GET',
        allowancePath,
        undefined,
        TEST,
      );
      const grant = {
        passId: member.passId,
        ownerGeneration: member.ownerGeneration,
        eventRevision,
        included: 1,
      };
      const allowance = await admin.send('POST', allowancePath, grant, TEST);
      expect(allowance.remaining).toBe(1);
      await admin.send(
        'POST',
        `${path}/guest-tickets`,
        {
          passId: guest.passId,
          ownerGeneration: guest.ownerGeneration,
          eventRevision,
        },
        TEST,
      );
      const code = await testBarcode(admin, member.passId);
      const desk = await openDesk(admin, browser, org.id, event.id);
      try {
        const { approvalId, guestApproval, idempotencyKey } = await selectParty(member, guest);
        const screen = desk.page;
        await hardwareCode(screen, code);
        await screen.getByRole('button', { name: 'Review party' }).click();
        const admit = screen.getByRole('button', { name: 'Admit 3 1 included · 1 ticket' });
        await expect(admit).toBeVisible();
        if (scenario === 'capacity taken') {
          const other = await issue(
            admin,
            org.id,
            template,
            {
              holder: uid('Other entrant'),
              memberId: uid('ENTRY').toUpperCase(),
            },
            undefined,
            'test',
            null,
          );
          const result = await deviceCall(screen, 'POST', '/actions', {
            input: { passId: other.id, method: 'manual' },
            actionId: 'check_in',
            clientTs: Date.now(),
            idempotencyKey: uuidv7(),
          });
          expect(result.body.kind).toBe('ok');
        }
        if (scenario === 'ticket transfer') {
          await admin.send(
            'POST',
            '/api/v1/holders/reassign',
            {
              passId: guest.passId,
              email: `${uid('new-holder')}@example.test`,
            },
            TEST,
          );
        }
        if (scenario === 'guest withdrew') {
          await guest.api.send('DELETE', `${admissions}/${guestApproval}`);
        }
        const interrupted = scenario === 'lost response';
        const lost: { receipt?: string; body?: string | null } = {};
        if (interrupted) {
          await screen.route(
            '**/api/v1/scan/parties',
            async (route) => {
              const committed = await route.fetch();
              if (committed.ok()) {
                const receipt = await committed.json();
                if (receipt.admitted === 3 && receipt.replay === false)
                  lost.receipt = receipt.receiptId;
                lost.body = route.request().postData();
              }
              await route.abort('connectionreset');
            },
            { times: 1 },
          );
        }
        const submitted = screen.waitForResponse((r) => r.url().endsWith('/api/v1/scan/parties'));
        await admit.click();
        if (interrupted) {
          await screen.getByRole('button', { name: 'Retry admission' }).click();
          expect(lost.receipt).toBeTruthy();
        }
        const response = await submitted;
        const body = response.request().postDataJSON();
        expect(body.approvalId === approvalId && body.idempotencyKey === idempotencyKey).toBe(true);
        const success = scenario === 'admitted' || interrupted;
        expect(response.status()).toBe(success ? 200 : 409);
        if (interrupted) {
          expect(response.request().postData() === lost.body).toBe(true);
          expect(await response.json()).toMatchObject({
            receiptId: lost.receipt,
            admitted: 3,
            replay: true,
            counts: null,
          });
          await expect(screen.getByText('Already admitted', { exact: true })).toBeVisible();
          await expect(screen.getByTestId('scan-count')).toHaveText('3/3');
        } else if (success) {
          await expect(screen.getByText('Admitted 3', { exact: true })).toBeVisible();
          const receipt = await response.json();
          expect(receipt).toMatchObject({
            admitted: 3,
            replay: false,
            counts: { event: { arrived: 3, inside: 3 } },
          });
          const replay = await deviceCall(screen, 'POST', '/parties', body);
          expect(replay.status).toBe(200);
          expect(replay.body).toEqual({ ...receipt, replay: true, counts: null });
        } else {
          await expect(screen.getByText('See desk', { exact: true })).toBeVisible();
          const retry = await deviceCall(screen, 'POST', '/parties', body);
          expect(retry.status).toBe(409);
        }
        const current = await admin.send('GET', path, undefined, TEST);
        expect(current.arrived).toBe(success ? 3 : scenario === 'capacity taken' ? 1 : 0);
        const remaining = await admin.send<GuestAllowancePage>(
          'GET',
          allowancePath,
          undefined,
          TEST,
        );
        expect(remaining.items.find((item) => item.passId === member.passId)?.allowance).toEqual({
          ...allowance,
          remaining: success ? 0 : 1,
        });
        const visits = await deviceCall<IncludedGuest[]>(
          screen,
          'GET',
          `/parties/included?passId=${member.passId}`,
        );
        expect(visits.status).toBe(200);
        expect(visits.body).toEqual(
          success
            ? [
                {
                  number: 1,
                  inside: true,
                  canReturn: false,
                  unitId: expect.any(String),
                  visitId: expect.any(String),
                },
              ]
            : [],
        );
      } finally {
        await desk.context.close();
      }
    } finally {
      await guestContext.close();
      await admin.dispose();
    }
  });
}
