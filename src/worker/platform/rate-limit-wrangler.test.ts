import { describe, expect, it } from 'vitest';
import wranglerConfig from '../../../wrangler.jsonc?raw';
import { ORG_RATES, PLATFORM_WRITE_LIMIT, TIERS } from './rate-limit.ts';

const bindings = new Map(
  (
    JSON.parse(
      wranglerConfig
        .split('\n')
        .filter((line) => !line.trim().startsWith('//'))
        .join('\n')
        .replace(/,(\s*[}\]])/g, '$1'),
    ) as { ratelimits: { name: string; simple: { limit: number; period: number } }[] }
  ).ratelimits.map((b) => [b.name, b.simple] as const),
);

describe('wrangler.jsonc rate limits', () => {
  it.each([
    ...Object.entries(TIERS),
    ...Object.entries(ORG_RATES),
    ['platform write', { name: 'RL_PLATFORM_WRITE', limit: PLATFORM_WRITE_LIMIT }] as const,
  ])('%s has the binding and limit the code charges', (_tier, { name, limit }) => {
    expect(bindings.get(name), name).toEqual({ limit, period: 60 });
  });
});
