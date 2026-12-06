import { beforeAll, describe, expect, it } from 'vitest';
import { TrainingSetupStateSchema } from '../../../shared/contracts/scan-training-setup.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const save = (printed: boolean) => ({
  setup: {
    roles: ['scanner'],
    preset: 'gym',
    modulesOn: [],
    modulesOff: [],
    houseRules: ['No re-entry'],
    contacts: [],
    replacedRows: {},
    requirePractice: 'offer',
  },
  controls: {
    pieces: ['door_guide'],
    stations: { door: 2 },
    cards: {},
    paper: 'letter',
    cardStock: 'badge_insert',
    cover: 'panel',
    size: 'standard',
    motif: 'none',
  },
  printed,
});

describe('training setup', () => {
  it('is empty before a save, then keeps what was saved and the printed edition', async () => {
    const s = await fixture.parent('Training');
    const base = `/scanning-sessions/${s.id}/training-setup`;
    const got = await fixture.call('GET', base);
    expect(await got.clone().text()).toContain('setup');
    const empty = TrainingSetupStateSchema.parse(await got.json());
    expect(empty.setup).toBeNull();

    const draft = await fixture.call('PUT', base, save(false));
    expect(draft.status).toBe(200);
    const drafted = TrainingSetupStateSchema.parse(await draft.json());
    expect(drafted.setup?.houseRules).toEqual(['No re-entry']);
    expect(drafted.setup?.printedEdition).toBeNull();
    expect(drafted.currentEdition).toBeTypeOf('string');

    const printed = TrainingSetupStateSchema.parse(
      await (await fixture.call('PUT', base, save(true))).json(),
    );
    expect(printed.setup?.printedEdition).toBe(printed.currentEdition);

    const kept = TrainingSetupStateSchema.parse(
      await (await fixture.call('PUT', base, save(false))).json(),
    );
    expect(kept.setup?.printedEdition).toBe(printed.currentEdition);
  });

  it('audits each save without the text of the setup', async () => {
    const s = await fixture.parent('Training audit');
    await fixture.call('PUT', `/scanning-sessions/${s.id}/training-setup`, save(true));
    const row = await fixture.kit.env.DB.prepare(
      "SELECT detail FROM audit_log WHERE target_id = ? AND action = 'scanning.training_setup_saved'",
    )
      .bind(s.id)
      .first<{ detail: string }>();
    expect(row?.detail).not.toContain('No re-entry');
    expect(JSON.parse(row?.detail ?? '{}')).toMatchObject({ preset: 'gym', printed: true });
  });
});
