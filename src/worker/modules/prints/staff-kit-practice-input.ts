import type { TrainingPresetId } from '../../../shared/contracts/scan-practice.ts';
import type { PersonaId } from '../../../shared/staff-training/personas.ts';
import type { ApprovalMode } from '../../../shared/staff-training/rounds-b.ts';
import type { DoorInput } from './staff-kit-door-p1.ts';
import type { KitForm } from './staff-kit-model.ts';
import type { PracticeFacts } from './staff-kit-practice-facts.ts';

/**
 * The practice codes' text, server side only. They never reach the API or a contract: a pack is the one
 * place they leave the server, as drawn vector codes.
 */
export interface PracticeCodes {
  /** Personas that have a code of their own. */
  byPersona: Partial<Record<PersonaId, string>>;
  /** One practice pass per accepted template. */
  byTemplate: Record<string, string>;
  /** The P4 code, which is no pass. */
  notFound: string;
}

/** What a form page draws of a template's own pass. */
export interface PassArt {
  bg: string;
  fg: string;
  label: string;
  logo: string;
  fields: { label: string; value: string }[];
}

export interface PracticeTemplate {
  id: string;
  name: string;
  forms: KitForm[];
  art: PassArt;
  /** `null` when the form pages draw no Paper (a Paper size is not known). */
  paperSize: string | null;
}

/** What the Practice pack prints, resolved from the session and the org. */
export interface PracticeInput {
  door: DoorInput;
  title: string;
  preset: TrainingPresetId;
  paper: 'letter' | 'legal' | 'ledger' | 'tabloid';
  templates: PracticeTemplate[];
  codes: PracticeCodes;
  /** How a manager approves here; the approval round swaps its step to match. Absent: PIN. */
  approvalMode?: ApprovalMode;
  /** The Lobby round needs a kiosk station in the roles. */
  lobby: boolean;
  /** Show-rule signals the session knows beyond its roles and modules. */
  facts?: Partial<PracticeFacts>;
}
