import { describe, expect, it } from 'vitest';
import { KIOSK_ALLOWED_ENDPOINTS } from '../../../shared/contracts/scan-kiosk-api.ts';
import { kioskProfileAttemptCalls } from '../api/scan-api-kiosk-profile-attempt.ts';
import { scanId } from '../platform/id.ts';
import { CONFIG } from './fixtures.test-support.ts';
import { managerDesk } from './manager-desk.ts';
import { cancelManagerPresentation, prepareManagerPresentation } from './manager-presentation.ts';
import { fakeKioskServer } from './test-kit.ts';

const view = () => ({ screen: 'welcome' });
const help = () => ({ id: 'h1', state: 'open', expiresAt: 5, onTheWay: false });

describe('kiosk api', () => {
  it('has a typed call for every device endpoint on the allowlist, and no other path', async () => {
    const reservation = { state: 'reserved', presentation: 'A'.repeat(43), expiresAt: 1000 };
    let serial = 0;
    const s = fakeKioskServer({
      'POST /scan/kiosk/staff/profile-desk/card-only/preview': () => ({
        caseId: 'case',
        presentation: 'form',
        recipient: 'Arc',
        purpose: 'day_pass_eligibility',
        outputs: ['full_name'],
        hint: '4821',
        expiresAt: 1000,
        revision: 1,
      }),
      'POST /scan/kiosk/staff/profile-desk/card-only/save': () => ({
        step: 'continue',
        continuation: 'done',
      }),
      'POST /scan/kiosk/staff/profile-desk/card-only/view': () => ({
        step: 'display',
        receiptId: 'receipt',
        expiresAt: 1000,
        values: { full_name: 'Sample A' },
      }),
      'POST /scan/kiosk/staff/profile-desk/card-only/outcome': () => ({ step: 'desk' }),
      'POST /scan/kiosk/staff/profile-desk/challenge': () => ({
        challengeId: 'desk',
        locator: 'H'.repeat(43),
        expiresAt: 1000,
      }),
      'POST /scan/kiosk/staff/profile-desk/challenge/cancel': () => ({ cancelled: true }),
      'POST /scan/kiosk/staff/profile-desk/open': () => ({
        caseId: 'case',
        presentationId: 'tap',
        revision: 1,
        expiresAt: 1000,
        choices: ['reset', 'card'],
      }),
      'POST /scan/kiosk/staff/profile-desk/resolve': () => ({
        caseId: 'case',
        revision: 2,
        step: 'reopen',
        invitationId: 'invite',
      }),
      'POST /scan/kiosk/staff/profile-desk/admit': () => ({
        screen: 'welcome',
        card: { band: 'in' },
      }),
      'POST /scan/kiosk/staff/profile-desk/cancel': () => ({
        caseId: 'case',
        revision: 2,
        state: 'cancelled',
      }),
      'POST /scan/kiosk/staff/profile-attempt/action': () => ({ actionId: 'visit' }),
      'POST /scan/kiosk/staff/profile-presentations/intent': (body) => ({
        ...(body as object),
        signature: 'B'.repeat(43),
        expiresAt: 1000,
      }),
      'POST /scan/kiosk/staff/profile-presentations': () => {
        throw new Error('Lost response');
      },
      'POST /scan/kiosk/staff/profile-presentations/status': () => ({
        ...reservation,
        presentation: String(++serial).padStart(43, 'A'),
      }),
      'POST /scan/kiosk/staff/profile-presentations/cancel': () => ({
        ...reservation,
        state: 'cancelled',
      }),
      'GET /scan/kiosk/config': () => CONFIG,
      'POST /scan/kiosk/heartbeat': () => ({ configEpoch: 1, paused: false }),
      'POST /scan': view,
      'POST /scan/profile-checks': () => ({ step: 'none' }),
      'POST /scan/profile-checks/{id}/customer': () => ({ step: 'stopped' }),
      'POST /scan/kiosk/lookup': view,
      'POST /scan/kiosk/code': view,
      'POST /scan/kiosk/confirm': view,
      'GET /scan/kiosk/hosts': () => ({ items: [] }),
      'POST /scan/kiosk/walk-in': view,
      'POST /scan/kiosk/handoff/{id}/revoke': () => undefined,
      'GET /scan/kiosk/roster': () => ({ entries: [], cursor: null, asOf: 1, validUntil: 2 }),
      'POST /scan/kiosk/batch': () => ({ items: [] }),
      'GET /scan/kiosk/live': () => ({ cursor: null, events: [] }),
      'POST /scan/kiosk/staff/lookup': () => ({ items: [] }),
      'POST /scan/kiosk/staff/admit': view,
      'POST /scan/kiosk/approve': view,
      'POST /scan/kiosk/approve/pin': view,
      'POST /scan/kiosk/staff/pause': () => ({ paused: true }),
      'POST /scan/kiosk/staff/resume': () => ({ paused: false }),
      'POST /scan/kiosk/staff/exit': () => ({ unpaired: true }),
      'POST /scan/help': help,
      'POST /scan/help/{id}/cancel': help,
      'GET /scan/help/{id}': help,
    });
    const a = s.api;
    await a.config();
    await a.hosts('ad');
    await a.walkIn({
      details: { firstName: 'A', lastName: 'B', email: 'a@b.co' },
      acceptances: [],
      idempotencyKey: 'idem-0001',
    });
    await a.batch({
      items: [{ idempotencyKey: scanId(), code: 'X', method: 'hid', clientTs: 1 }],
    });
    await a.heartbeat({ screen: 'home', camera: 'unknown' });
    await a.scan({ code: 'X', method: 'camera' });
    const signal = new AbortController().signal;
    await a.profilePreflight(
      { idempotencyKey: scanId(), input: { method: 'camera', code: 'X' }, actionId: 'auto' },
      signal,
    );
    await a.profileCustomer('attempt', { operation: 'cancel' }, signal);
    const { actionId } = await kioskProfileAttemptCalls(s.request).kioskProfileAttemptAction(
      { attemptId: scanId() },
      { signal },
    );
    const capture = await prepareManagerPresentation(
      s.request,
      actionId,
      scanId(),
      signal,
      () => 1,
    );
    const proof = await capture({
      uid: '04abccaabbee01',
      source: 'webnfc',
      tech: 'unknown',
      ndef: { type: 'U', value: 'https://example.test/card' },
    });
    if (!proof.reference) throw new Error('Expected a manager presentation reference.');
    await cancelManagerPresentation(s.request, proof.reference);
    if (
      KIOSK_ALLOWED_ENDPOINTS.some(
        (ep) => String(ep.path) === '/scan/kiosk/staff/profile-desk/challenge',
      )
    ) {
      for (const kind of ['save', 'view']) {
        const desk = managerDesk(
          { request: s.request, ...kioskProfileAttemptCalls(s.request) },
          scanId,
          () => 1,
          true,
        );
        const signal = new AbortController().signal;
        const challenge = await desk.challenge(scanId(), signal);
        const idempotencyKey = scanId();
        await desk.arm(challenge.challengeId, idempotencyKey, signal);
        const reserved = await desk.reserve(
          {
            idempotencyKey,
            tag: {
              source: 'webnfc',
              uid: '04abccaabbee01',
              tech: 'unknown',
              ndef: { type: 'U', value: 'https://example.test/card' },
            },
          },
          signal,
        );
        const opened = await desk.open(reserved, signal, challenge.challengeId);
        if (
          desk.card &&
          KIOSK_ALLOWED_ENDPOINTS.some(
            (ep) => String(ep.path) === '/scan/kiosk/staff/profile-desk/card-only/preview',
          )
        ) {
          const key = scanId();
          await desk.card.arm(opened, key, signal);
          const second = await desk.card.reserve(
            {
              idempotencyKey: key,
              tag: {
                source: 'reader',
                tech: 'a',
                uid: '04abccaabbee01',
                ndef: { type: 'U', value: 'https://example.test/card' },
              },
            },
            signal,
          );
          const notice = await desk.card.preview(opened, second, signal);
          if (kind === 'save') {
            const result = await desk.card.save(opened, notice, { full_name: 'Sample A' }, signal);
            if (
              result.step === 'continue' &&
              KIOSK_ALLOWED_ENDPOINTS.some(
                (ep) => String(ep.path) === '/scan/kiosk/staff/profile-desk/admit',
              )
            ) {
              await desk.admit(
                {
                  caseId: opened.caseId,
                  continuation: result.continuation,
                  idempotencyKey: scanId(),
                },
                signal,
              );
              continue;
            }
          } else {
            const display = await desk.card.view(opened, notice, signal);
            await desk.card.outcome(opened, display.receiptId, 'mismatch', signal);
          }
        }
        await desk.resolve(opened, 'reset', signal);
        await desk.cancel(opened);
        await desk.cancelChallenge(challenge.challengeId);
      }
    }
    await a.lookup({ kind: 'email', value: 'a@b.co' });
    await a.code({ code: 'h6k3-4v5j' });
    await a.confirm({ handles: ['h'] });
    await a.approvePin({ grant: scanId(), pin: '482193' });
    await a.approve({ grant: scanId() });
    await a.revokeHandoff('ho1');
    await a.roster();
    await a.live('c1');
    await a.staffSignIn({ pin: '123456' });
    await a.staffBadge({ read: { code: 'B1', method: 'wedge' } });
    await a.staffBadgePin({ challenge: 'ch1', pin: '246810' });
    await a.staffSignOut();
    await a.staffLookup({ q: 'ad' });
    await a.staffAdmit({ lastRefusal: true });
    await a.staffPause();
    await a.staffResume();
    await a.staffExit({ pin: '123456' });
    await a.raiseHelp({ topic: 'kiosk_help', idempotencyKey: 'k1' } as never);
    await a.cancelHelp('h1');
    await a.help('h1');
    const seen = s.calls.map((c) => `${c.method} ${c.path}`);
    // The device type and capability calls belong to the shared scan shell, not the kiosk client.
    const shell = new Set(['/scan/device/type', '/scan/device']);
    for (const e of KIOSK_ALLOWED_ENDPOINTS.filter((x) => !shell.has(x.path)))
      expect(
        seen.some((p) => new RegExp(`^${e.method} ${e.path.replace('{id}', '[^/]+')}$`).test(p)),
        `${e.method} ${e.path}`,
      ).toBe(true);
  });

  it('throws on a path outside the allowlist', async () => {
    const s = fakeKioskServer({});
    await expect(s.api.config()).rejects.toThrow('No fake');
  });
});
