import { type ScannerSettings, ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';

/** The show rules of the guide (02-content 2.1): which blocks and pages a door gets. */
export interface PracticeFacts {
  scanner: boolean;
  desk: boolean;
  manager: boolean;
  lobby: boolean;
  approval: boolean;
  pin: boolean;
  badge: boolean;
  stepUp: boolean;
  monitor: boolean;
  marquee: boolean;
  duo: boolean;
  live: boolean;
  trueTag: boolean;
  basicTag: boolean;
  quad: boolean;
  print: boolean;
  required: boolean;
  capacity: boolean;
  zones: boolean;
}

/** What the input says, with `input.facts` over it. A signal nothing sets is false. */
export function factsOf(input: PracticeInput): PracticeFacts {
  const roles = input.door.setup.roles;
  const print = input.templates.some((t) => t.forms.includes('card') || t.forms.includes('paper'));
  const base: PracticeFacts = {
    scanner: roles.includes('scanner'),
    desk: roles.includes('desk'),
    manager: roles.includes('manager'),
    lobby: input.lobby,
    approval: input.door.modules.includes('approval'),
    pin: roles.includes('desk') || roles.includes('manager'),
    badge: false,
    stepUp: false,
    monitor: false,
    marquee: false,
    duo: false,
    live: false,
    trueTag: false,
    basicTag: false,
    quad: print,
    print,
    required: false,
    capacity: false,
    zones: false,
  };
  return { ...base, ...input.facts };
}

/** The signals a session's own settings carry. Unreadable settings give none. */
export function factsOfSettings(raw: string): Partial<PracticeFacts> {
  let parsed: ScannerSettings | null = null;
  try {
    const r = ScannerSettingsSchema.safeParse(JSON.parse(raw));
    parsed = r.success ? r.data : null;
  } catch {
    parsed = null;
  }
  if (!parsed) return {};
  const codes = parsed.checkIn?.acceptedCodes ?? [];
  return {
    pin: parsed.staffSignIn,
    trueTag: codes.includes('secure-nfc'),
    basicTag: codes.includes('basic-nfc') || codes.includes('secure-nfc'),
    monitor: parsed.monitorAudience !== undefined,
    capacity: parsed.hardLimit === true,
  };
}
