import { describe, expect, it } from 'vitest';
import { HOUR, hit, NOW, withEngine } from './harness.ts';

describe('alerts dedupe', () => {
  it('sends one mail for 1000 events', () =>
    withEngine({}, async ({ engine, sent }) => {
      await engine.ingest(
        Array.from({ length: 1000 }, () => hit('BREAKGLASS_FAILED')),
        [],
        NOW,
      );
      expect(sent).toHaveLength(1);
      expect(sent[0]?.message).toMatchObject({
        kind: 'first',
        count: 1000,
        code: 'BREAKGLASS_FAILED',
      });
      await engine.ingest([hit('BREAKGLASS_FAILED')], [], NOW + 1000);
      expect(sent).toHaveLength(1);
    }));

  it('holds a threshold until it is reached', () =>
    withEngine({}, async ({ engine, sent }) => {
      await engine.ingest(
        Array.from({ length: 4 }, () => hit('DENIED_AUDIT')),
        [],
        NOW,
      );
      expect(sent).toHaveLength(0);
      await engine.ingest([hit('DENIED_AUDIT')], [], NOW + 1000);
      expect(sent).toHaveLength(1);
      expect(sent[0]?.message.count).toBe(5);
    }));

  it('sends once for two concurrent ingests', () =>
    withEngine({}, async ({ engine, sent }) => {
      await Promise.all([
        engine.ingest([hit('BREAKGLASS_USED')], [], NOW),
        engine.ingest([hit('BREAKGLASS_USED')], [], NOW),
      ]);
      expect(sent).toHaveLength(1);
    }));

  it('opens a new window after the window ends', () =>
    withEngine({}, async ({ engine, sent }) => {
      await engine.ingest([hit('BREAKGLASS_USED')], [], NOW);
      await engine.ingest([hit('BREAKGLASS_USED', 'wallet', NOW + 2 * HOUR)], [], NOW + 2 * HOUR);
      expect(sent).toHaveLength(2);
    }));

  it('digests the events after the first mail, and a quiet code sends nothing', () =>
    withEngine({}, async ({ engine, sent }) => {
      await engine.ingest([hit('BREAKGLASS_FAILED')], [], NOW);
      await engine.ingest([hit('KEK_REWRAP_FAILED')], [], NOW);
      await engine.ingest(
        Array.from({ length: 411 }, () => hit('BREAKGLASS_FAILED')),
        [],
        NOW + 60_000,
      );
      sent.length = 0;
      await engine.digest(NOW + 30 * 60_000);
      expect(sent).toHaveLength(1);
      expect(sent[0]?.message).toMatchObject({
        kind: 'digest',
        code: 'BREAKGLASS_FAILED',
        count: 411,
      });
      await engine.digest(NOW + 31 * 60_000);
      expect(sent).toHaveLength(1);
    }));

  it('caps sends at 12 an hour, then one storm mail', () =>
    withEngine({}, async ({ engine, sent }) => {
      const codes = [
        'BREAKGLASS_USED',
        'BREAKGLASS_FAILED',
        'AUTH_DENIED_CAP',
        'IDP_SCIM_BREAKER',
        'CRON_HOOK_FAILED',
        'KEK_REWRAP_FAILED',
        'KEK_REWRAP_STATE_LOST',
        'IDENTITY_ROTATION_FAILED',
        'ALERT_TEST',
      ];
      const aux = [
        'binding.drift',
        'binding.idp_auth',
        'binding.unsafe_config',
        'binding.breaker',
        'binding.drift_storm',
      ];
      for (const c of codes) await engine.ingest([hit(c)], [], NOW);
      for (const c of aux) await engine.ingest([hit(c, 'polaris-binding')], [], NOW);
      const kinds = sent.map((s) => s.message.kind);
      expect(kinds.filter((k) => k === 'first')).toHaveLength(12);
      expect(kinds.filter((k) => k === 'storm')).toHaveLength(1);
      expect(sent).toHaveLength(13);
      // The two over the cap are counted and arrive in the next hour's digest.
      sent.length = 0;
      await engine.digest(NOW + HOUR);
      expect(sent.map((s) => s.message.kind)).toEqual(['digest', 'digest']);
    }));

  it('records producer heartbeats once a day and reports health without addresses', () =>
    withEngine({ alertTo: ['owner@example.test'] }, async ({ engine }) => {
      await engine.ingest([], ['wallet', 'polaris-binding'], NOW);
      engine.setRecipients(['A@Example.test', 'a@example.test', 'bad', 'b@example.test'], NOW);
      const h = engine.health(NOW);
      expect(h.producers.map((p) => p.worker)).toEqual(['polaris-binding', 'wallet']);
      expect(h).toMatchObject({
        recipients: 3,
        recipientsSyncedAt: NOW,
        hasAlertTo: true,
        lastErrorCode: null,
      });
      expect(JSON.stringify(h)).not.toContain('@');
    }));
});

describe('alerts recipients', () => {
  const DAY = 24 * HOUR;

  it('mails only ALERT_TO once the synced list is over 48 hours old', () =>
    withEngine({ alertTo: ['owner@example.test'] }, async ({ engine, sent }) => {
      engine.setRecipients(['gone@example.test'], NOW - 3 * DAY);
      await engine.ingest([hit('BREAKGLASS_USED')], [], NOW);
      expect(sent[0]?.to).toEqual(['owner@example.test']);
      expect(engine.health(NOW).recipients).toBe(1);
    }));

  it('mails the synced list too while it is fresh', () =>
    withEngine({ alertTo: ['owner@example.test'] }, async ({ engine, sent }) => {
      engine.setRecipients(['admin@example.test'], NOW - DAY);
      await engine.ingest([hit('BREAKGLASS_USED')], [], NOW);
      expect([...(sent[0]?.to ?? [])].sort()).toEqual(['admin@example.test', 'owner@example.test']);
    }));

  it('keeps a real list when a sync arrives empty', () =>
    withEngine({ alertTo: [] }, async ({ engine, sent }) => {
      engine.setRecipients(['admin@example.test'], NOW - HOUR);
      engine.setRecipients([], NOW);
      expect(engine.health(NOW).recipientsSyncedAt).toBe(NOW - HOUR);
      await engine.ingest([hit('BREAKGLASS_USED')], [], NOW);
      expect(sent[0]?.to).toEqual(['admin@example.test']);
    }));
});

describe('alerts digest after a skipped first mail', () => {
  it('words it as the first report from the first hit', () =>
    withEngine({}, async ({ engine, sent }) => {
      // Fourteen windows: twelve mails, the storm notice, then one that is only counted.
      const many = Array.from({ length: 14 }, (_, i) =>
        hit('BREAKGLASS_USED', 'wallet', NOW + i * 2 * HOUR),
      );
      await engine.ingest(many, [], NOW);
      await engine.digest(NOW + HOUR);
      const digests = sent.filter((s) => s.message.kind === 'digest');
      expect(digests.length).toBeGreaterThan(0);
      for (const d of digests) {
        expect(d.message.neverMailed).toBe(true);
        expect(d.message.firstAt).toBeGreaterThan(NOW);
      }
    }));
});
