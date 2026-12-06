import { Link } from '@tanstack/react-router';
import { FileText, ListChecks, Printer, RotateCcw, Users } from 'lucide-react';
import {
  KIT_PIECE_IDS,
  type KitPiece,
  TRAINING_LIMITS,
  type TrainingPresetId,
  type TrainingRole,
} from '@/shared/contracts/scan-practice.ts';
import { POCKET_ROW_IDS } from '@/shared/contracts/scan-practice-ids.ts';
import type { TrainingFacts } from '@/shared/contracts/scan-training-setup.ts';
import { POCKET_ROW_COPY } from '@/shared/copy/scan-practice-cards.ts';
import { MODULE_COPY } from '@/shared/copy/scan-practice-modules.ts';
import { PRESET_COPY } from '@/shared/copy/scan-practice-presets.ts';
import { MODULES } from '@/shared/staff-training/modules.ts';
import { TRAINING_PRESETS } from '@/shared/staff-training/presets.ts';
import {
  Button,
  CheckboxField,
  Combobox,
  FormField,
  SegmentedControl,
  SwitchRow,
  Textarea,
} from '@/web/ui/index.ts';
import { SectionHead } from '@/web/ui/section-head.tsx';
import {
  differsFromPreset,
  type KitDraft,
  type KitStation,
  moduleIsOn,
  resetToPreset,
  STATION,
  unsupportedModules,
  withModule,
} from './print-kit-draft.ts';
import { MARKER_ICON } from './print-kit-markers.ts';

type Set = (patch: Partial<KitDraft>) => void;
type Errors = Partial<Record<string, string>>;

export const PIECE_LABEL: Record<KitPiece, string> = {
  door_guide: 'Door guide',
  practice_pack: 'Rehearsal Guide practice pack',
  pocket_cards: 'Pocket cards',
  kiosk_card: 'Lobby card',
};
export const ROLE_LABEL: Record<TrainingRole, string> = {
  scanner: 'Scanner',
  desk: 'Desk',
  kiosk: 'Lobby',
  manager: 'Manager',
};
const ROLES = Object.keys(ROLE_LABEL) as TrainingRole[];
const PAPER = [
  { value: 'letter', label: 'Letter' },
  { value: 'legal', label: 'Legal' },
  { value: 'ledger', label: 'Ledger' },
  { value: 'tabloid', label: 'Tabloid' },
] as const;
const toggle = <T,>(list: readonly T[], item: T, on: boolean) =>
  on ? [...list.filter((i) => i !== item), item] : list.filter((i) => i !== item);

export function PiecesStep({
  draft,
  set,
  errors,
  rehearsalTitle,
  lobby,
}: {
  draft: KitDraft;
  set: Set;
  errors: Errors;
  rehearsalTitle: string;
  /** A Lobby is paired to the session; the Lobby card is offered only then. */
  lobby: boolean;
}) {
  return (
    <SectionHead icon={Printer} title="Pieces" id="kit-pieces">
      <fieldset className="m-0 grid gap-2 border-0 p-0" aria-label="Pieces">
        {KIT_PIECE_IDS.filter((piece) => piece !== 'kiosk_card' || lobby).map((piece) => (
          <CheckboxField
            key={piece}
            label={piece === 'practice_pack' ? rehearsalTitle : PIECE_LABEL[piece]}
            checked={draft.pieces.includes(piece)}
            onCheckedChange={(on) => set({ pieces: toggle(draft.pieces, piece, on === true) })}
          />
        ))}
      </fieldset>
      {errors.pieces ? <p className="text-sm text-danger-fg">{errors.pieces}</p> : null}
    </SectionHead>
  );
}

export function UseStep({
  draft,
  set,
  facts,
  sessionId,
  orgId,
  onLeave,
}: {
  draft: KitDraft;
  set: Set;
  facts: TrainingFacts | undefined;
  sessionId: string;
  orgId: string;
  onLeave: () => void;
}) {
  const reset = () => set(resetToPreset(draft));
  const unsupported = unsupportedModules(facts);
  return (
    <div className="grid gap-6">
      <SectionHead icon={Users} title="Roles" id="kit-roles">
        <fieldset className="m-0 flex flex-wrap gap-x-5 gap-y-2 border-0 p-0" aria-label="Roles">
          {ROLES.map((role) => (
            <CheckboxField
              key={role}
              label={ROLE_LABEL[role]}
              checked={draft.roles.includes(role)}
              onCheckedChange={(on) => set({ roles: toggle(draft.roles, role, on === true) })}
            />
          ))}
        </fieldset>
      </SectionHead>
      <SectionHead icon={ListChecks} title="Use" id="kit-use">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-56">
            <FormField label="Use type">
              {(p) => (
                <Combobox
                  id={p.id}
                  value={draft.preset}
                  placeholder="Choose a use"
                  searchPlaceholder="Search uses"
                  emptyText="No uses"
                  onValueChange={(preset) => set(resetToPreset(draft, preset as TrainingPresetId))}
                  options={TRAINING_PRESETS.map((t) => {
                    const Marker = t.marker ? MARKER_ICON[t.marker] : undefined;
                    return {
                      value: t.id,
                      label: PRESET_COPY[t.id].name,
                      ...(Marker ? { icon: <Marker className="size-4" aria-hidden /> } : {}),
                    };
                  })}
                />
              )}
            </FormField>
          </div>
          <Button
            variant="ghost"
            size="sm"
            iconStart={<RotateCcw aria-hidden />}
            disabled={!differsFromPreset(draft)}
            onClick={reset}
          >
            Reset to preset
          </Button>
        </div>
        <ul className="m-0 mt-2 grid gap-3 p-0">
          {MODULES.map((m) => {
            const lacking = unsupported.includes(m.id);
            return (
              <li key={m.id} className="list-none">
                <SwitchRow
                  label={MODULE_COPY[m.id].name}
                  checked={!lacking && moduleIsOn(draft, m.id)}
                  disabled={lacking}
                  onCheckedChange={(on) => set(withModule(draft, m.id, on))}
                />
                {lacking ? (
                  <p className="m-0 mt-1 flex flex-wrap gap-x-2 text-xs text-fg-muted">
                    {MODULE_COPY[m.id].needs}
                    <Link
                      to="/admin/o/$orgId/scanning/sessions/$sessionId"
                      params={{ orgId, sessionId }}
                      className="text-accent-fg underline"
                      onClick={onLeave}
                    >
                      Set up
                    </Link>
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      </SectionHead>
    </div>
  );
}

/** Live counts for a line-per-row field: lines used and the longest line. Turns red past a limit. */
function Counter({ text }: { text: string }) {
  const rows = text.split('\n').filter((l) => l.trim());
  const longest = Math.max(0, ...text.split('\n').map((l) => l.length));
  const over = rows.length > TRAINING_LIMITS.textLines || longest > TRAINING_LIMITS.textLineChars;
  return (
    <p
      className={`m-0 mt-1 text-right text-xs tabular-nums ${over ? 'text-danger-fg' : 'text-fg-muted'}`}
      aria-live="polite"
    >
      {rows.length}/{TRAINING_LIMITS.textLines} lines · longest {longest}/
      {TRAINING_LIMITS.textLineChars}
    </p>
  );
}

export function TextStep({ draft, set, errors }: { draft: KitDraft; set: Set; errors: Errors }) {
  const max = TRAINING_LIMITS.replacedBackRows;
  const lineHint = `${TRAINING_LIMITS.textLines} lines of ${TRAINING_LIMITS.textLineChars}`;
  return (
    <div className="grid gap-6">
      <SectionHead icon={FileText} title="House rules" id="kit-rules">
        <FormField label="House rules" error={errors.houseRules}>
          {(p) => (
            <Textarea
              {...p}
              value={draft.houseRules}
              placeholder={lineHint}
              onChange={(e) => set({ houseRules: e.target.value })}
            />
          )}
        </FormField>
        <Counter text={draft.houseRules} />
        <FormField label="Contacts" error={errors.contacts}>
          {(p) => (
            <Textarea
              {...p}
              value={draft.contacts}
              placeholder={lineHint}
              onChange={(e) => set({ contacts: e.target.value })}
            />
          )}
        </FormField>
        <Counter text={draft.contacts} />
      </SectionHead>
      {draft.roles.includes('scanner') && draft.houseRules.trim() ? (
        <SectionHead icon={ListChecks} title={`Replace card rows · up to ${max}`} id="kit-rows">
          <fieldset className="m-0 grid gap-2 border-0 p-0" aria-label="Replaced rows">
            {POCKET_ROW_IDS.map((id) => (
              <CheckboxField
                key={id}
                label={POCKET_ROW_COPY[id].title}
                checked={draft.replacedScanner.includes(id)}
                disabled={
                  !draft.replacedScanner.includes(id) && draft.replacedScanner.length >= max
                }
                onCheckedChange={(on) =>
                  set({ replacedScanner: toggle(draft.replacedScanner, id, on === true) })
                }
              />
            ))}
          </fieldset>
        </SectionHead>
      ) : null}
    </div>
  );
}

const STATION_LABEL: Record<KitStation, string> = { door: 'Door', desk: 'Desk', kiosk: 'Lobby' };
const COPIES = [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }));

export function PaperStep({ draft, set }: { draft: KitDraft; set: Set }) {
  const row = 'flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-1.5';
  return (
    <div className="grid gap-6">
      <SectionHead icon={Printer} title="Paper" id="kit-paper">
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised">
          <div className={row}>
            <span className="text-sm">Paper</span>
            <SegmentedControl
              label="Paper"
              value={draft.paper}
              onValueChange={(paper) => set({ paper })}
              options={PAPER}
            />
          </div>
          <div className={row}>
            <span className="text-sm">Card stock</span>
            <SegmentedControl
              label="Card stock"
              value={draft.cardStock}
              onValueChange={(cardStock) => set({ cardStock })}
              options={[
                { value: 'badge_insert', label: 'Badge insert' },
                { value: 'cr80', label: 'CR80' },
              ]}
            />
          </div>
          <div className={row}>
            <span className="text-sm">Cover</span>
            <SegmentedControl
              label="Cover"
              value={draft.cover}
              onValueChange={(cover) => set({ cover })}
              options={[
                { value: 'panel', label: 'Panel' },
                { value: 'band', label: 'Band' },
                { value: 'rule', label: 'Rule' },
              ]}
            />
          </div>
          <div className={row}>
            <span className="text-sm">Size</span>
            <SegmentedControl
              label="Size"
              value={draft.size}
              onValueChange={(size) => set({ size })}
              options={[
                { value: 'standard', label: 'Standard' },
                { value: 'large', label: 'Large' },
              ]}
            />
          </div>
          <div className={`${row} [&>div]:flex-1`}>
            <SwitchRow
              label="Pass art"
              checked={draft.motif === 'template_art'}
              onCheckedChange={(on) => set({ motif: on ? 'template_art' : 'none' })}
            />
          </div>
        </div>
      </SectionHead>
      {draft.pieces.includes('door_guide') ? (
        <SectionHead icon={Users} title="Door guide copies" id="kit-station-copies">
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised">
            {draft.roles
              .flatMap((role) => {
                const station = STATION[role];
                return station ? [station] : [];
              })
              .map((station) => (
                <div key={station} className={row}>
                  <span className="text-sm">{STATION_LABEL[station]}</span>
                  <SegmentedControl
                    label={`${STATION_LABEL[station]} copies`}
                    value={String(draft.stationCopies[station] ?? 1)}
                    onValueChange={(n) =>
                      set({ stationCopies: { ...draft.stationCopies, [station]: Number(n) } })
                    }
                    options={COPIES}
                  />
                </div>
              ))}
          </div>
        </SectionHead>
      ) : null}
      {draft.pieces.includes('pocket_cards') ? (
        <SectionHead icon={Users} title="Pocket card copies" id="kit-card-copies">
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised">
            {draft.roles.map((role) => (
              <div key={role} className={row}>
                <span className="text-sm">{ROLE_LABEL[role]}</span>
                <SegmentedControl
                  label={`${ROLE_LABEL[role]} card copies`}
                  value={String(draft.cardCopies[role] ?? 1)}
                  onValueChange={(n) =>
                    set({ cardCopies: { ...draft.cardCopies, [role]: Number(n) } })
                  }
                  options={COPIES}
                />
              </div>
            ))}
          </div>
        </SectionHead>
      ) : null}
    </div>
  );
}
