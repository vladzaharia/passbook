import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('worker test config', () => {
  it('declares no queue consumer, so no job is delivered after its file ends', () => {
    // A real consumer delivers a queued job a few seconds after the send and loads the whole Worker entry
    // lazily. When the test file has ended by then, Vitest has torn its environment down and workerd logs an
    // uncaught EnvironmentTeardownError. Tests call the handler directly: worker.queue(batch, env, ctx).
    const config = readFileSync('test/wrangler.vitest.jsonc', 'utf8');
    expect(config).not.toMatch(/"consumers"\s*:/);
  });
});
