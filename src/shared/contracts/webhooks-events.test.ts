import { describe, expect, it } from 'vitest';
import { OutboundEventTypeSchema, SUBSCRIBABLE_EVENT_TYPES } from './webhooks-events.ts';

describe('OutboundEventTypeSchema', () => {
  it('leaves out every connection event, so a failed op never forwards itself', () => {
    for (const t of SUBSCRIBABLE_EVENT_TYPES.filter((x) => x.startsWith('connection.')))
      expect(OutboundEventTypeSchema.safeParse(t).success, t).toBe(false);
    expect(OutboundEventTypeSchema.safeParse('pass.scanned').success).toBe(true);
  });
});
