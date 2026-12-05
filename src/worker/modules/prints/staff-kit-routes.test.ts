import { beforeAll, describe, expect, it } from 'vitest';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const request = {
  pieces: ['door_guide'],
  stations: { door: 1 },
  cards: {},
  setup: {
    roles: ['scanner'],
    preset: 'gym',
    modulesOn: [],
    modulesOff: [],
    houseRules: [],
    contacts: [],
    replacedRows: {},
    requirePractice: 'off',
  },
  paper: 'letter',
  cardStock: 'badge_insert',
  cover: 'panel',
  size: 'standard',
  motif: 'none',
};

describe('POST /scanning-sessions/{id}/staff-kit/door-guide', () => {
  it('renders the Door guide as a PDF', async () => {
    const session = await fixture.parent('Kit door');
    const res = await fixture.call(
      'POST',
      `/scanning-sessions/${session.id}/staff-kit/door-guide`,
      request,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5))).toBe('%PDF-');
  });

  it('charges the org render budget before rendering', async () => {
    const session = await fixture.parent('Kit budget');
    const env = fixture.kit.env as unknown as Record<string, unknown>;
    const original = env.RL_TEMPLATE_UPLOAD;
    const keys: string[] = [];
    env.RL_TEMPLATE_UPLOAD = {
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        return { success: false };
      },
    };
    try {
      const res = await fixture.call(
        'POST',
        `/scanning-sessions/${session.id}/staff-kit/door-guide`,
        request,
      );
      expect(res.status).toBe(429);
      expect(keys).toEqual([`staff-kit:org:${fixture.kit.org.id}`]);
    } finally {
      env.RL_TEMPLATE_UPLOAD = original;
    }
  });
});
