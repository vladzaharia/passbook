import type { Confirm, TagTypeFacts } from '../nfc/policy.ts';
import type { SunSeen } from '../nfc/repo-sun.ts';
import type { TagAssurance } from '../nfc/systems/types.ts';
import type { PickReq } from './pick-action.ts';

export type TagAction = PickReq & { choosing: boolean };

/** The tag a scan was read from, its active binding and the pass the scan acts on. */
export interface ScanTagAuthority {
  tagId: string;
  bindingId: string;
  managed?: true;
  scope: 'pass' | 'user';
  userId: string | null;
  passId: string;
  ownerGeneration: number;
  selectionRevision: string | null;
  tagRef: string;
  system: 'uid' | 'sun';
  expiresAt: number | null;
  /** What the tag proves: a template that asks for more refuses it at commit too. */
  assurance: TagAssurance;
  /** The tag's type (null: Standard): the template and its uses are re-checked against it at commit. */
  type?: TagTypeFacts | null;
  /** The second factor this door asks of the tag: its type's, and the session's for a Basic tag. */
  confirm?: Confirm;
  /** With only one candidate, check for consumption during the authoritative pass evaluation. */
  soleAction?: TagAction;
  /** A SUN read: the counter the scan's claim consumes, in the same batch. */
  sun?: SunSeen;
}
