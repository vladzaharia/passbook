import type {
  TrainingModuleId,
  TrainingPresetId,
  TrainingRole,
  TrainingSetup,
} from '../../../shared/contracts/scan-practice.ts';
import { ACCEPTED_CODE_LABEL } from '../../../shared/copy/accepted-codes.ts';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { KIT_COPY, RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import {
  POCKET_ROW_COPY,
  ROLE_CARD_COPY,
  ROLE_CARD_FOOT,
  ROLE_RULE_COPY,
} from '../../../shared/copy/scan-practice-cards.ts';
import { PRESET_BY_ID } from '../../../shared/staff-training/presets.ts';
import { RULE, type RuleId, type RuleRow } from '../../../shared/staff-training/rule.ts';
import {
  CORE_POCKET_ROWS,
  POCKET_ROWS,
  type PocketRowId,
  ROLE_CARD_ROW_ICONS,
  ROLE_CARD_ROW_IDS,
  type RoleCardRowId,
} from '../../../shared/staff-training/situations.ts';
import { CARD_COPY } from './staff-kit-cards-copy.ts';
import { type DoorRow, fill, greenlightWords, KIT_PRINT_COPY } from './staff-kit-copy.ts';
import type { DoorInput } from './staff-kit-door-p1.ts';

export interface CardRow {
  /** The situation id the shared lists use; House rules replace rows by it. */
  id: string;
  icon: string;
  title: string;
  body: string;
  /** Checklist lines drawn as square outlines under the title. */
  checks?: readonly string[];
}

/** What the card rows need from the session and the setup. */
export interface CardRowInput {
  doorRows: readonly DoorRow[];
  modules: readonly TrainingModuleId[];
  preset: TrainingPresetId;
  houseRules: readonly string[];
  replaced: TrainingSetup['replacedRows'];
  roles: readonly TrainingRole[];
  /** The door's accepted code kinds and Greenlight modes; the pocket rows use their plain words when unset. */
  codes?: DoorInput['codes'];
  greenlight?: DoorInput['greenlight'];
}

const BLANK = '________';

/** Shared icon names the print icon set does not carry, by the ones that stand in for them. */
const PRINT_ICON: Readonly<Record<string, string>> = {
  pause: 'square-pause',
  'rectangle-ellipsis': 'lock',
};
export const printIcon = (name: string): string => PRINT_ICON[name] ?? name;
export const MAX_BACK_ROWS = 6;
export const MAX_REPLACED = 2;

/** A row body with the session's words in; null when a placeholder has nothing to say. */
function resolve(body: string, inp: CardRowInput): string | null {
  const row = (label: string) => inp.doorRows.find((r) => r.label === label);
  const again = row(KIT_PRINT_COPY.doorRows.letInAgain.label);
  const offline = row(KIT_PRINT_COPY.doorRows.offline.label);
  if (body.includes('{rule}') && !again) return null;
  if (body.includes('{mode}') && !offline) return null;
  if (body.includes('{houseRule}') && !inp.houseRules[0]) return null;
  return body
    .replace('{rule}', again ? `${again.label}: ${again.value}.` : '')
    .replace('{mode}', offline ? `${offline.value}.` : '')
    .replace('{call}', `${KIT_COPY.tonightsCalls}: ${BLANK}`)
    .replace('{houseRule}', inp.houseRules[0] ?? '')
    .replace(' \u00b7 {n}', '')
    .trim();
}

/** The row's body in the door's own words: the typed pass code, the tag tier, the Greenlight modes. */
function variant(id: PocketRowId, body: string, inp: CardRowInput): string {
  const codes = inp.codes ?? [];
  if (id === 'wont_scan' && codes.includes('typed')) return KIT_PRINT_COPY.wontScanTyped;
  if (id === 'tag' && codes.length > 0) {
    const secure = codes.includes('secure-nfc');
    const basic = codes.includes('basic-nfc');
    if (secure !== basic)
      return fill(
        KIT_PRINT_COPY.tagBody,
        ACCEPTED_CODE_LABEL[secure ? 'secure-nfc' : 'basic-nfc'],
        'tier',
      );
  }
  if (id === 'needs_manager' && inp.greenlight?.length)
    return fill(KIT_PRINT_COPY.greenlightBody, greenlightWords(inp.greenlight), 'modes');
  return body;
}

function scannerRows(inp: CardRowInput): CardRow[] {
  const on = new Set<string>(inp.modules);
  const core = [...CORE_POCKET_ROWS];
  const rows: CardRow[] = [];
  const seen = new Set<string>();
  const take = (id: PocketRowId): boolean => {
    const body = resolve(POCKET_ROW_COPY[id].body, inp);
    if (body === null || seen.has(id)) return false;
    seen.add(id);
    rows.push({
      id,
      icon: printIcon(POCKET_ROWS[id].icon),
      title: POCKET_ROW_COPY[id].title,
      body: variant(id, body, inp),
    });
    return true;
  };
  for (const id of PRESET_BY_ID[inp.preset].pocketRows) {
    const m = POCKET_ROWS[id].module;
    // A row whose module is off, or that has nothing to say here, is replaced by the next core row.
    if ((m !== 'core' && !on.has(m)) || !take(id)) {
      const next = core.find((c) => !seen.has(c));
      if (next) take(next);
    }
  }
  // LiveCode on and no row for it: it takes the last row that is not a core one when the card is full.
  if (on.has('livecode') && !seen.has('old_code')) {
    const at = rows.findLastIndex((r) => !(CORE_POCKET_ROWS as readonly string[]).includes(r.id));
    if (rows.length >= MAX_BACK_ROWS && at >= 0) rows.splice(at, 1);
    if (rows.length < MAX_BACK_ROWS) take('old_code');
  }
  return rows.slice(0, MAX_BACK_ROWS);
}

type RoleId = RoleCardRowId;

function roleRows(role: Exclude<TrainingRole, 'scanner'>, inp: CardRowInput): CardRow[] {
  const on = new Set<string>(inp.modules);
  let ids: string[] = [...ROLE_CARD_ROW_IDS[role]];
  if (role === 'desk') {
    // Undo is the front foot. The rest follow what the door tracks and who else is on.
    ids = ids.filter((id) => id !== 'undo');
    if (!on.has('groups')) ids = ids.filter((id) => id !== 'family');
    if (!on.has('ins_outs')) ids = ids.filter((id) => id !== 'mark_out' && id !== 'whos_in');
    if (!inp.roles.includes('kiosk')) ids = ids.filter((id) => id !== 'kiosk_sent');
    if (ids.length > MAX_BACK_ROWS) ids = ids.filter((id) => id !== 'mark_out');
  }
  if (role === 'manager' && !on.has('capacity')) ids = ids.filter((id) => id !== 'full');
  return ids.slice(0, MAX_BACK_ROWS).flatMap((id): CardRow[] => {
    const key = id as RoleId & keyof typeof ROLE_CARD_COPY;
    const copy = ROLE_CARD_COPY[key];
    // A row with nothing to say is left out, never printed as a bare title.
    const body = key === 'open' ? '' : resolve(copy.body, inp);
    if (body === null || (body === '' && key !== 'open')) return [];
    return [
      {
        id,
        icon: printIcon(ROLE_CARD_ROW_ICONS[key]),
        title: key === 'kiosk_sent' ? CARD_COPY.lobbySentTitle : copy.title,
        body,
        ...(key === 'open' ? { checks: CARD_COPY.openChecks } : {}),
      },
    ];
  });
}

/** The back rows of a role's card, at most six. House rules replace up to two rows the manager picked. */
export function backRows(role: TrainingRole, inp: CardRowInput): CardRow[] {
  const rows = role === 'scanner' ? scannerRows(inp) : roleRows(role, inp);
  const picked = (inp.replaced[role] ?? []).slice(0, MAX_REPLACED) as readonly string[];
  // A house rule a row already prints is not used again for a replaced row.
  const spare = inp.houseRules.filter((t) => !rows.some((r) => r.body === t));
  let line = 0;
  return rows.map((r) => {
    const text = spare[line];
    if (!picked.includes(r.id) || text === undefined) return r;
    line += 1;
    return { id: r.id, icon: CARD_COPY.houseRuleIcon, title: CARD_COPY.houseRule, body: text };
  });
}

export interface FrontRow {
  rule: RuleRow;
  head: string;
  action: string;
  examples: string[];
}

/** Headlines of the verdicts the session can produce for a tone, at most three. */
export function examplesOf(tone: RuleRow['tone'], modules: readonly TrainingModuleId[]): string[] {
  const on = new Set<string>(modules);
  const r = SCAN_COPY.reasons;
  const lines: Record<RuleRow['tone'], (string | null)[]> = {
    green: [SCAN_COPY.verdict.checkedIn, on.has('ins_outs') ? SCAN_COPY.verdict.checkedOut : null],
    yellow: [
      r.cooldown.headline,
      on.has('ins_outs') ? r.still_inside.headline : null,
      on.has('wrong_door') ? r.not_yet_valid.headline : null,
      on.has('approval') ? r.needs_approval.headline : null,
      on.has('capacity') ? r.capacity_full.headline : null,
    ],
    red: [
      r.not_found.headline,
      r.voided.headline,
      r.expired.headline,
      on.has('wrong_door') ? r.wrong_event.headline : null,
    ],
    grey: [r.network.headline, r.timeout.headline],
  };
  const out = lines[tone].filter((v): v is string => v !== null && !v.includes('{'));
  return [...new Set(out)].slice(0, 3);
}

/** The four rule rows with the role's actions; examples only where asked for. */
export function frontRows(
  role: Exclude<TrainingRole, 'kiosk'>,
  modules: readonly TrainingModuleId[],
  withExamples: boolean,
): FrontRow[] {
  return RULE.map((rule) => {
    const id: RuleId = rule.id;
    const action = role === 'scanner' ? RULE_COPY[id].action : ROLE_RULE_COPY[role][id];
    const ex = withExamples && role === 'scanner' ? examplesOf(rule.tone, modules) : [];
    return {
      rule,
      head: RULE_COPY[id].heading,
      action,
      examples: ex,
    };
  });
}

/** The foot line under the front rows; the Lobby's is carried by its rows. */
export function footLine(role: TrainingRole, undoMinutes: number): string | null {
  if (role === 'kiosk') return null;
  // The print font has no command-key glyph.
  return fill(ROLE_CARD_FOOT[role], undoMinutes).replace('\u2318', 'Ctrl or Cmd ');
}
