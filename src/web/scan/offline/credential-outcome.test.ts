import { assert, expect, it, vi } from 'vitest';
import { presentOutcome } from '../machine/present.ts';
import type { ScanInput, ScanOutcome } from '../machine/types.ts';
import { bandOf } from '../operator/record/record-band-model.ts';
import { verdictView } from '../result/verdict-view.ts';
import { createOfflineController } from './controller.ts';
import { createMemoryQueueStore } from './queue-store.ts';
import { createRosterStore } from './roster.ts';
import { createMemoryKeyValue } from './wipe.ts';

const input: ScanInput = {
  id: 'read',
  sig: 't:test',
  method: 'nfc',
  at: 1000,
  tag: { source: 'native', tech: 'a', uid: '0423456789abcd' },
};

it.each([
  ['advisory', 'heads_up', 'Basic · unverified', 'amber'],
  ['saved', 'queued', 'Basic · on list', 'green'],
  ['repeat', 'heads_up', 'Already read', 'amber'],
] as const)(
  'shows the compact %s verdict without claiming a staff check-in',
  async (result, kind, title, tint) => {
    const outcome = vi.fn<(key: string, value: ScanOutcome) => void>();
    const reader = createOfflineController({
      mode: 'list',
      scannerId: 'scanner',
      api: { roster: vi.fn(), batch: vi.fn() },
      queue: createMemoryQueueStore(createMemoryKeyValue()),
      roster: createRosterStore(createMemoryKeyValue(), createMemoryKeyValue()),
      credentials: { decide: async () => result },
      meta: createMemoryKeyValue(),
      clock: { now: () => input.at, setTimeout: vi.fn(), clearTimeout: vi.fn() },
      online: () => false,
      scope: () => 'session:1',
      timeZone: () => 'UTC',
      counts: () => null,
      emit: { outcome, queue: vi.fn(), status: vi.fn() },
    });
    await reader.decide(input.id, input, false);
    reader.dispose();
    const o = outcome.mock.calls[0]?.[1];
    assert(o);
    expect(o).toMatchObject({ local: true, kind, action: null, scanId: null, overridable: false });
    const view = presentOutcome(o, 'door', { holdResults: false });
    expect(view.tint).toBe(tint);
    expect(view.announcement).toBe(
      result === 'repeat' ? 'Already read. No new entry' : `${title}. Saved offline`,
    );
    expect(bandOf(o, 'scan', { now: input.at, desk: true })?.title).toBe(title);
    for (const density of ['glance', 'full'] as const) {
      const card = verdictView(o, {
        density,
        clock: input.at,
        deskApprovals: false,
        tagRead: true,
        eventNote: null,
      });
      expect(card.title).toBe(title);
      expect(card.shown).toBe(result === 'saved' ? 'ok' : 'heads_up');
    }
  },
);
