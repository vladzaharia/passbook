import type { z } from 'zod';
import type { TagRead } from '../../../shared/contracts/nfc-tags.ts';
import type { CardValues } from '../../../shared/contracts/scan-card-only.ts';
import type {
  KioskApproval,
  KioskConfig,
  KioskFindMeKindSchema,
  KioskView,
  KioskWalkInSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import type { KioskHelpViewSchema } from '../../../shared/contracts/scan-kiosk-api.ts';
import type { ProfilePreflightResult } from '../../../shared/contracts/scan-profile-checks.ts';
import type { ManagerCase, ManagerScreen } from './manager-port.ts';

export type KioskFindMeKind = z.infer<typeof KioskFindMeKindSchema>;
export type KioskHelpView = z.infer<typeof KioskHelpViewSchema>;
export type KioskInputMethod = 'camera' | 'hid' | 'nfc';

/** What a request was for, so a failure goes to the right screen. */
export type KioskSource = 'pass' | 'lookup' | 'code' | 'confirm' | 'walkin' | 'offline' | 'approve';

/** One agreement as the guest has answered it; `signature` is a base64 PNG held only here. */
export interface WalkInSign {
  agreed: boolean;
  typedName: string;
  signature?: string;
}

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
  hostName?: string;
  /** By agreement version id. */
  sign: Record<string, WalkInSign>;
  /** The guest signs as a guardian for one minor. */
  minor: { on: boolean; name: string };
  /** One key per walk-in attempt: a retry of the same details never issues twice. */
  idempotencyKey: string | null;
}

export type WalkInBody = z.input<typeof KioskWalkInSchema>;
export interface WalkInHost {
  id: string;
  displayName: string;
}
/** The host search: nothing is listed until the guest searches. `failed`: the search could not run. */
export interface WalkInPicker {
  query: string;
  results: WalkInHost[] | null;
  busy: boolean;
  failed: boolean;
}

/** A `kiosk_admit` raise: its handle redeems only while this request's waiting screen is up (K-D18). */
export interface AdmitGrant {
  handle: string;
}

export type KioskReview = Extract<ProfilePreflightResult, { step: 'review' }>['request'];

export type KioskScreen =
  | ManagerScreen
  | { s: 'profile'; step: 'checking'; until: number }
  | { s: 'profile'; step: 'review'; request: KioskReview; until: number }
  | { s: 'profile'; step: 'receipt'; locator: string; until: number }
  | { s: 'home' }
  | { s: 'checking'; source: KioskSource; since: number; visible: boolean }
  /** "Opened on your phone": the guest took the handoff. */
  | { s: 'opened'; since: number }
  /** A server answer: welcome, goodbye, choose, partial, see_desk or locked. */
  | {
      s: 'view';
      view: KioskView;
      since: number;
      picked: string[];
      via: KioskSource;
      protectedReferral?: true;
    }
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
      /** 0 is Details, then one step per agreement, then Review. */
      i: number;
      sending: boolean;
      draft: WalkInDraft;
      picker: WalkInPicker | null;
      /** The last send did not reach the server: Check in again retries under the same key. */
      failed: boolean;
    }
  | {
      s: 'help';
      protectedReferral?: true;
      /** `unstaffed`: nobody to reach (offline, no hub answer), so the unstaffed text shows. */
      phase: 'raising' | 'waiting' | 'unstaffed';
      topic: 'kiosk_help' | 'kiosk_admit';
      requestId: string | null;
      onTheWay: boolean;
      since: number;
      admit: AdmitGrant | null;
    }
  /** A verified badge on see-desk: the review sheet for one refused read. Staff details live only here. */
  | {
      s: 'approve';
      approval: KioskApproval;
      busy: boolean;
      /** A server code, or null. */
      error: string | null;
      /** A wrong PIN counts here; the screen shakes its dots. */
      refusals: number;
      touchedAt: number;
    }
  | {
      s: 'staff';
      privateReview?: true;
      phase: 'pin' | 'menu';
      busy: boolean;
      /** A wrong PIN counts here; the screen shakes its dots. */
      refusals: number;
      error: string | null;
      /** "{name} · {role}", the one place a staff name shows. */
      who: { name: string; role: string } | null;
      /** A badge read that needs the personal PIN: the pad answers it. */
      challenge: { id: string; expiresAt: number } | null;
      touchedAt: number;
    };

export interface KioskState {
  config: KioskConfig | null;
  screen: KioskScreen;
  /** Server-driven stops: the screen is the slate until they clear. */
  /** `suspended`: the plan no longer includes Kiosk (FEATURE_NOT_INCLUDED); the slate says to see the desk. */
  halt: 'paused' | 'closed' | 'suspended' | null;
  /** Bumped on every wipe, so an answer to a request made before it is dropped. */
  epoch: number;
  now: number;
  idle: { lastInputAt: number; warning: boolean };
  net: { online: boolean; since: number };
  /** Find me's device lock: misses and when it lifts. It survives every reset. */
  lock: { misses: number; until: number | null };
  /** Offline pass scans can run from the roster. */
  rosterQualifies: boolean;
  /** Host searches the walk-in has spent since the last idle reset or finished walk-in; closing the panel keeps them. */
  hostSearches: number;
  /** When the last pass scan was sent to the desk: staff may admit it for a while. */
  lastRefusal: number | null;
  /** The `scanId` that refusal was sent under: what a badge read approves. */
  lastRefusalId: string | null;
}

export type KioskOpen =
  | { to: 'lookup'; kind: KioskFindMeKind; direction?: 'out' }
  | { to: 'code' }
  | { to: 'walkin' }
  | { to: 'help' }
  /** Ask staff to approve the scan that was just refused. `scanId` is the one the scan was sent under. */
  | { to: 'admit'; scanId: string }
  | { to: 'staff'; privateReview?: true };

export type KioskEvent = { now: number } & (
  | { type: 'managerReady'; epoch: number }
  | { type: 'managerDone'; epoch: number; result?: 'welcome' | 'see_desk' }
  | { type: 'managerTap'; tag: TagRead; epoch: number }
  | { type: 'managerState'; epoch: number; screen: ManagerScreen }
  | { type: 'managerAction'; epoch: number; action: 'reset' | 'skip' | 'card' }
  | { type: 'managerSave'; epoch: number; values: CardValues }
  | { type: 'managerOutcome'; epoch: number; outcome: 'matched' | 'mismatch' }
  | { type: 'profileReview'; epoch: number; request: KioskReview }
  | {
      type: 'profileFinish';
      epoch: number;
      result: 'cancel' | 'desk' | 'refresh';
      attemptId?: string;
    }
  | { type: 'receiptOffer'; epoch: number }
  | { type: 'tick' }
  | { type: 'touch' }
  | { type: 'config'; config: KioskConfig }
  | { type: 'net'; online: boolean }
  | { type: 'roster'; qualifies: boolean }
  | { type: 'halt'; halt: 'paused' | 'closed' | 'suspended' | null }
  | { type: 'scan'; code: string; method: KioskInputMethod }
  | ({ type: 'open' } & KioskOpen)
  | { type: 'edit'; value: string }
  | { type: 'lookupGo' }
  | { type: 'codeGo' }
  | { type: 'pick'; handle: string }
  | { type: 'confirm' }
  | { type: 'walkInEdit'; patch: Partial<WalkInDraft['details']> }
  | { type: 'walkInSign'; versionId: string; patch: Partial<WalkInSign> }
  | { type: 'walkInMinor'; patch: Partial<WalkInDraft['minor']> }
  | { type: 'walkInNext' }
  | { type: 'walkInBack' }
  | { type: 'walkInJump'; i: number }
  | {
      type: 'walkInHost';
      op:
        | { is: 'open' | 'close' | 'search' | 'clear' }
        | { is: 'query'; value: string }
        | { is: 'pick'; host: WalkInHost };
    }
  | { type: 'hostsFound'; epoch: number; q: string; results: WalkInHost[] | null }
  | { type: 'walkInGo'; key: string }
  | { type: 'view'; epoch: number; source: KioskSource; view: KioskView; scanId?: string }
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
  | { type: 'staffIn'; epoch: number; proofUntil?: number; who: { name: string; role: string } }
  | { type: 'staffFail'; epoch: number; error: string }
  | { type: 'staffChallenge'; epoch: number; challenge: string; expiresAt: number }
  | { type: 'approvePin'; pin: string }
  | { type: 'approveAdmit' }
  | { type: 'approveFail'; epoch: number; error: string }
  | { type: 'opened'; id?: string }
  | { type: 'done' }
);

/** What the controller runs after a transition. Each answer comes back as an event under `epoch`. */
export type KioskEffect =
  | { t: 'managerStart'; epoch: number }
  | { t: 'managerArm'; epoch: number; challengeId: string }
  | { t: 'managerCardArm'; epoch: number; current: ManagerCase }
  | { t: 'managerDiscard'; challengeId: string }
  | { t: 'managerTap'; epoch: number; tag: TagRead; current?: ManagerCase }
  | { t: 'managerAction'; epoch: number; current: ManagerCase; action: 'skip' | 'reset' }
  | {
      t: 'managerSave';
      epoch: number;
      screen: Extract<ManagerScreen, { step: 'form' }>;
      values: CardValues;
    }
  | {
      t: 'managerOutcome';
      epoch: number;
      screen: Extract<ManagerScreen, { step: 'display' }>;
      outcome: 'matched' | 'mismatch';
    }
  | { t: 'managerCancel'; current: ManagerCase }
  | { t: 'profileCancel'; attemptId: string }
  | { t: 'scan'; epoch: number; code: string; method: KioskInputMethod; approves?: string }
  | { t: 'approve'; epoch: number; grant: string }
  | { t: 'approvePin'; epoch: number; grant: string; pin: string }
  | { t: 'offlineScan'; epoch: number; code: string; method: KioskInputMethod }
  | { t: 'lookup'; epoch: number; kind: KioskFindMeKind; value: string; direction: 'out' | null }
  | { t: 'code'; epoch: number; code: string }
  | { t: 'confirm'; epoch: number; handles: string[]; requestId?: string }
  | { t: 'walkIn'; epoch: number; body: WalkInBody }
  | { t: 'hosts'; epoch: number; q: string }
  | { t: 'helpRaise'; epoch: number; topic: 'kiosk_help' | 'kiosk_admit'; scanId?: string }
  | { t: 'helpCancel'; id: string }
  | { t: 'handoffRevoke'; id: string }
  | { t: 'staffSignIn'; epoch: number; pin: string; challenge?: string; privateReview?: true }
  | { t: 'staffBadge'; epoch: number; code: string; method: KioskInputMethod; privateReview?: true }
  | { t: 'staffSignOut' };

/** An event as a caller sends it: the controller stamps `now` from its clock. */
export type KioskInput = KioskEvent extends infer E
  ? E extends unknown
    ? Omit<E, 'now'>
    : never
  : never;
