import type { FormsData } from '../../../pass-forms/index.ts';
import fixture from '../../accepted/forms-fixture.json' with { type: 'json' };
import { formsOf } from '../../accepted/model.ts';
import { type AcceptedSource, setAcceptedSource } from '../../accepted/source.ts';

/** The pass-forms fixture, built once in node and stored as JSON: the browser cannot run the blueprint build. */
const forms = (): FormsData =>
  JSON.parse(JSON.stringify(fixture), (_k, v) =>
    v && typeof v === 'object' && '$date' in v ? new Date(v.$date) : v,
  );

/** One preview per name; ids are `t0`, `t1`, ... like the gallery and test sessions. `fail` rejects the load. */
export const fixtureSource = (names: string[], fail = false): AcceptedSource => ({
  load: async () => {
    if (fail) throw new Error('offline');
    const data = forms();
    return names.map((name, i) => ({ id: `t${i}`, name, forms: formsOf(data), data }));
  },
});

/** Until the SK22 feed lands the app has no source: the gallery and the tests install this one. */
export const installAccepted = (names: string[], fail = false): void =>
  setAcceptedSource(fixtureSource(names, fail));
