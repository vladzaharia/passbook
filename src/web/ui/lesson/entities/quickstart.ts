import { DeveloperHomeSchema } from '../../../../shared/contracts/developer-home.ts';
import { api } from '../../../lib/api.ts';
import { createAdapter } from '../adapter.ts';

/** The sandbox's Quickstart progress as one row: `done` once the last of pass, change and webhook landed. */
export const adapter = createAdapter({
  kind: 'quickstart',
  roots: [['developer', 'home']],
  fetch: async (_scope, signal) => {
    const home = await api.get('/api/v1/developer/home', DeveloperHomeSchema, { signal });
    return [{ id: 'progress', done: home.progress?.doneAt != null }];
  },
});
