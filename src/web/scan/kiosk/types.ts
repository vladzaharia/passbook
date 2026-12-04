import type { z } from 'zod';
import type { AgreementAcceptanceInput } from '../../../shared/contracts/scan-agreements.ts';
import type {
  KioskConfig,
  KioskFindMeKindSchema,
  KioskView,
} from '../../../shared/contracts/scan-kiosk.ts';
import type { KioskHelpViewSchema } from '../../../shared/contracts/scan-kiosk-api.ts';

export type KioskFindMeKind = z.infer<typeof KioskFindMeKindSchema>;
export type KioskHelpView = z.infer<typeof KioskHelpViewSchema>;
export type KioskInputMethod = 'camera' | 'hid' | 'nfc';

/** What a request was for, so a failure goes to the right screen. */
export type KioskSource = 'pass' | 'lookup' | 'code' | 'confirm' | 'walkin' | 'offline';

export interface WalkInDraft {
  details: {
    firstName?: string;
    lastName?: string;
    email?: string;
    phone?: string;
    company?: string;
    news?: boolean;
  };
  hostId?: string;
  acceptances: AgreementAcceptanceInput[];
  /** One key per walk-in attempt: a retry of the same details never issues twice. */
  idempotencyKey: string | null;
}

/** A `kiosk_admit` raise: its handle redeems only while this request's waiting screen is up (K-D18). */
export interface AdmitGrant {
  handle: string;
}

export type KioskScreen =
  | { s: 'home' }
  | { s: 'checking'; source: KioskSource; since: number; visible: boolean }
  /** "Opened on your phone": the guest took the handoff. */
  | { s: 'opened'; since: number }
  /** A server answer: welcome, goodbye, choose, partial, see_desk or locked. */
  | { s: 'view'; view: KioskView; since: number; picked: string[]; via: KioskSource }
  | {
      s: 'lookup';
      kind: KioskFindMeKind;
      direction: 'out' | null;
      value: string;
      busy: boolean;
      /** The last try found nobody. */
      missed: boolean;
    }
  | { s: 'code'; value: string; busy: boolean; failed: boolean }
  | {
      s: 'walkin';
      step: 'form' | 'sending';
      draft: WalkInDraft;
      failed: boolean;
    }
  | {
      s: 'help';
      /** `unstaffed`: nobody to reach (offline, no hub answer), so the unstaffed text shows. */
      phase: 'raising' | 'waiting' | 'unstaffed';
      topic: 'kiosk_help' | 'kiosk_admit';
      requestId: string | null;
      onTheWay: boolean;
      since: number;
      admit: AdmitGrant | null;
    }
  | {
      s: 'staff';
      phase: 'pin' | 'menu';
      busy: boolean;
      /** A wrong PIN counts here; the screen shakes its dots. */
      refusals: number;
      error: string | null;
      /** "{name} · {role}", the one place a staff name shows. */
      who: { name: string; role: string } | null;
      /** A badge read that needs the personal PIN: the pad answers it. */
      challenge: string | null;
      touchedAt: number;
    };

export interface KioskState {
  config: KioskConfig | null;
  screen: KioskScreen;
  /** Server-driven stops: the screen is the slate until they clear. */
  halt: 'paused' | 'closed' | null;
  /** Bumped on every wipe, so an answer to a request made before it is dropped. */
  epoch: number;
  now: number;
  idle: { lastInputAt: number; warning: boolean };
  net: { online: boolean; since: number };
  /** Find me's device lock: misses and when it lifts. It survives every reset. */
  lock: { misses: number; until: number | null };
  /** Offline pass scans can run from the roster. */
  rosterQualifies: boolean;
  /** When the last pass scan was sent to the desk: staff may admit it for a while. */
  lastRefusal: number | null;
}

export type KioskOpen =
  | { to: 'lookup'; kind: KioskFindMeKind; direction?: 'out' }
  | { to: 'code' }
  | { to: 'walkin' }
  | { to: 'help' }
  /** Ask staff to approve the scan that was just refused. `scanId` is the one the scan was sent under. */
  | { to: 'admit'; scanId: string }
  | { to: 'staff' };

export type KioskEvent = { now: number } & (
  | { type: 'tick' }
  | { type: 'touch' }
  | { type: 'config'; config: KioskConfig }
  | { type: 'net'; online: boolean }
  | { type: 'roster'; qualifies: boolean }
  | { type: 'halt'; halt: 'paused' | 'closed' | null }
  | { type: 'scan'; code: string; method: KioskInputMethod }
  | ({ type: 'open' } & KioskOpen)
  | { type: 'edit'; value: string }
  | { type: 'lookupGo' }
  | { type: 'codeGo' }
  | { type: 'pick'; handle: string }
  | { type: 'confirm' }
  | {
      type: 'walkInEdit';
      patch: Partial<WalkInDraft['details']>;
      hostId?: string;
      acceptances?: WalkInDraft['acceptances'];
    }
  | { type: 'walkInGo'; key: string }
  | { type: 'view'; epoch: number; source: KioskSource; view: KioskView }
  | {
      type: 'fail';
      epoch: number;
      source: KioskSource;
      kind: 'network' | 'rate' | 'server';
      retryAfterMs?: number;
    }
  | { type: 'helpRaised'; epoch: number; view: KioskHelpView }
  | { type: 'helpView'; epoch: number; view: KioskHelpView }
  /** The request never reached the hub: nobody to wait for. */
  | { type: 'helpFailed'; epoch: number }
  | { type: 'staffPin'; pin: string }
  | { type: 'staffIn'; epoch: number; who: { name: string; role: string } }
  | { type: 'staffFail'; epoch: number; error: string }
  | { type: 'staffChallenge'; epoch: number; challenge: string }
  | { type: 'opened' }
  | { type: 'done' }
);

/** What the controller runs after a transition. Each answer comes back as an event under `epoch`. */
export type KioskEffect =
  | { t: 'scan'; epoch: number; code: string; method: KioskInputMethod }
  | { t: 'offlineScan'; epoch: number; code: string; method: KioskInputMethod }
  | { t: 'lookup'; epoch: number; kind: KioskFindMeKind; value: string; direction: 'out' | null }
  | { t: 'code'; epoch: number; code: string }
  | { t: 'confirm'; epoch: number; handles: string[]; requestId?: string }
  | { t: 'walkIn'; epoch: number; draft: WalkInDraft }
  | { t: 'helpRaise'; epoch: number; topic: 'kiosk_help' | 'kiosk_admit'; scanId?: string }
  | { t: 'helpCancel'; id: string }
  | { t: 'handoffRevoke'; id: string }
  | { t: 'staffSignIn'; epoch: number; pin: string; challenge?: string }
  | { t: 'staffBadge'; epoch: number; code: string; method: KioskInputMethod }
  | { t: 'staffSignOut' };

/** An event as a caller sends it: the controller stamps `now` from its clock. */
export type KioskInput = KioskEvent extends infer E
  ? E extends unknown
    ? Omit<E, 'now'>
    : never
  : never;
