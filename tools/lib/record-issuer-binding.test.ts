import { expect, it } from 'vitest';
import { type AuxConfig, configProblems, readMainFacts, sharedImports } from './aux-workers.ts';
import { readJsonc } from './jsonc.ts';

it('routes Test records only to the private issuer and tracks changes to its shared codec', () => {
  const app = readJsonc<AuxConfig>('wrangler.jsonc');
  const aux = readJsonc<AuxConfig>('workers/record-issuer/wrangler.jsonc');
  expect(configProblems('record-issuer', aux, readMainFacts('.'))).toEqual([]);
  expect(app.services?.filter((s) => s.binding === 'RECORD_ISSUER')).toEqual([
    { binding: 'RECORD_ISSUER', service: aux.name, entrypoint: 'RecordIssuer' },
  ]);
  expect(app.vars).not.toHaveProperty('TEST_RECORD_KEYRING');
  expect(app.secrets?.required ?? []).not.toContain('TEST_RECORD_KEYRING');
  expect(sharedImports('.', 'record-issuer')).toContain('src/shared');
});
