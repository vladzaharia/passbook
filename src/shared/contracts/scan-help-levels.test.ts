import { describe, expect, it } from 'vitest';
import {
  HELP_PERSON_NOTE_CAP,
  ScanHelpDetailSchema,
  ScanHelpRaiseResponseSchema,
  type ScanHelpRequest,
} from './scan-help.ts';
import {
  SCAN_HELP_DOORBELL_STATES,
  ScanApprovalDoorbellSchema,
  ScanHelpDoorbellSchema,
  ScanHelpDoorbellStateSchema,
  ScanHelpRingSchema,
} from './scan-help-events.ts';

const ID = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const request: ScanHelpRequest = {
  id: ID,
  sessionId: ID,
  zoneId: null,
  requesterScannerId: ID,
  requesterStaffId: ID,
  requesterRole: 'door',
  requesterClass: 'scan',
  kind: 'approval',
  topic: 'act',
  needs: 'manager',
  requestHash: 'a'.repeat(64),
  passId: ID,
  scanId: null,
  reasonCode: 'cooldown',
  actionId: null,
  amount: null,
  max: null,
  state: 'open',
  level: 'normal',
  raisedAt: 1_900_000_000_000,
  expiresAt: 1_900_000_120_000,
  claimedByStaffId: null,
  claimedByScannerId: null,
  claimedAt: null,
  decidedByStaffId: null,
  decidedByScannerId: null,
  decidedAt: null,
  denyReason: null,
  resolvedBy: null,
  grantExpiresAt: null,
  usedScanId: null,
  version: 0,
};
const card = { holder: 'Ana P.', passLabel: 'Season Pass', photoUrl: null };

describe('raise response levels', () => {
  it('round-trips needsLevel and reachable', () => {
    const body = { request, responders: 3, needsLevel: 'high', reachable: false };
    expect(ScanHelpRaiseResponseSchema.parse(body)).toEqual(body);
    expect(ScanHelpRaiseResponseSchema.safeParse({ ...body, reachable: 0 }).success).toBe(false);
    expect(ScanHelpRaiseResponseSchema.safeParse({ ...body, needsLevel: 'root' }).success).toBe(
      false,
    );
  });

  it('parses a response from before the fields', () => {
    const old = ScanHelpRaiseResponseSchema.parse({ request, responders: 2 });
    expect(old).not.toHaveProperty('needsLevel');
    expect(old).not.toHaveProperty('reachable');
  });
});

describe('help detail for a responder', () => {
  it('round-trips the requester, device, level and summary', () => {
    const detail = {
      request,
      card,
      requesterName: 'Sam K.',
      deviceName: 'Door 2',
      needsLevel: 'high',
      summary: {
        action: 'Let in again',
        amount: null,
        max: null,
        reason: 'Already scanned',
        holder: 'Ana P.',
        device: 'Door 2',
      },
    };
    expect(ScanHelpDetailSchema.parse(detail)).toEqual(detail);
    const blank = { request, card, requesterName: null, deviceName: null, needsLevel: null };
    expect(ScanHelpDetailSchema.parse({ ...blank, summary: null })).toEqual({
      ...blank,
      summary: null,
    });
  });

  it('carries up to 3 person notes for the responder', () => {
    const note = {
      id: ID,
      at: 1,
      body: 'Prefers the side door',
      by: 'Sam',
      own: false,
      edited: false,
    };
    const notes = (n: number) => ({ request, card, personNotes: Array(n).fill(note) });
    expect(ScanHelpDetailSchema.parse(notes(HELP_PERSON_NOTE_CAP)).personNotes).toHaveLength(3);
    expect(ScanHelpDetailSchema.safeParse(notes(HELP_PERSON_NOTE_CAP + 1)).success).toBe(false);
    expect(ScanHelpDetailSchema.parse({ request, card })).not.toHaveProperty('personNotes');
  });

  it('parses a detail from before the fields', () => {
    const old = ScanHelpDetailSchema.parse({ request, card });
    for (const key of ['requesterName', 'deviceName', 'needsLevel', 'summary'])
      expect(old).not.toHaveProperty(key);
  });

  it('refuses a summary with fields the server never renders', () => {
    const summary = { action: 'Admit', amount: null, max: null, reason: null, holder: null };
    expect(
      ScanHelpDetailSchema.safeParse({ request, card, summary: { ...summary, device: 'D' } })
        .success,
    ).toBe(true);
    expect(
      ScanHelpDetailSchema.safeParse({
        request,
        card,
        summary: { ...summary, device: 'D', email: 'a@b.co' },
      }).success,
    ).toBe(false);
  });
});

describe('requester doorbell', () => {
  it('sends row states and coming, never in_person', () => {
    expect(SCAN_HELP_DOORBELL_STATES).toContain('coming');
    expect(SCAN_HELP_DOORBELL_STATES).toContain('approved');
    expect(SCAN_HELP_DOORBELL_STATES).not.toContain('in_person');
  });

  it('parses coming, every row state, and the retired in_person', () => {
    for (const state of [...SCAN_HELP_DOORBELL_STATES, 'in_person'])
      expect(ScanHelpDoorbellSchema.parse({ help: { id: ID, state } })).toEqual({
        help: { id: ID, state },
      });
    expect(ScanHelpDoorbellStateSchema.safeParse('gone').success).toBe(false);
  });
});

describe('device socket messages', () => {
  it('parses the responder ring', () => {
    const ring = { help: { id: ID, expiresAt: 1_900_000_000_000, level: 'escalated' } };
    expect(ScanHelpRingSchema.parse(ring)).toEqual(ring);
    expect(ScanHelpRingSchema.safeParse({ help: { id: ID } }).success).toBe(false);
  });

  it('parses the approver receipt doorbell', () => {
    expect(ScanApprovalDoorbellSchema.parse({ approval: { id: ID } })).toEqual({
      approval: { id: ID },
    });
    expect(ScanApprovalDoorbellSchema.safeParse({ approval: {} }).success).toBe(false);
  });
});
