import { Link } from '@tanstack/react-router';
import { ListChecks, Printer, RotateCcw, Users } from 'lucide-react';
import type { MouseEvent } from 'react';
import {
  KIT_PIECE_IDS,
  type KitPiece,
  type TrainingPresetId,
  type TrainingRole,
} from '@/shared/contracts/scan-practice.ts';
import type { TrainingFacts } from '@/shared/contracts/scan-training-setup.ts';
import { MODULE_COPY } from '@/shared/copy/scan-practice-modules.ts';
import { PRESET_COPY } from '@/shared/copy/scan-practice-presets.ts';
import { MODULES } from '@/shared/staff-training/modules.ts';
import { TRAINING_PRESETS } from '@/shared/staff-training/presets.ts';
import { Button, CheckboxField, Combobox, FormField, SwitchRow } from '@/web/ui/index.ts';
import { SectionHead } from '@/web/ui/section-head.tsx';
import {
  differsFromPreset,
  type KitDraft,
  moduleIsOn,
  resetToPreset,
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
export const toggle = <T,>(list: readonly T[], item: T, on: boolean) =>
  on ? [...list.filter((i) => i !== item), item] : list.filter((i) => i !== item);

export function PiecesStep({
  draft,
  set,
  errors,
  rehearsalTitle,
  lobby,
  loading = false,
}: {
  draft: KitDraft;
  set: Set;
  errors: Errors;
  rehearsalTitle: string;
  /** A Lobby is paired to the session; the Lobby card is offered only then. */
  lobby: boolean;
  /** Facts are still loading: the choices wait so the Lobby card is not toggled blind. */
  loading?: boolean;
}) {
  return (
    <SectionHead icon={Printer} title="Pieces" id="kit-pieces">
      <fieldset className="m-0 grid gap-2 border-0 p-0" aria-label="Pieces">
        {KIT_PIECE_IDS.filter((piece) => piece !== 'kiosk_card' || lobby).map((piece) => (
          <CheckboxField
            key={piece}
            label={piece === 'practice_pack' ? rehearsalTitle : PIECE_LABEL[piece]}
            checked={draft.pieces.includes(piece)}
            disabled={loading}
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
  onLeave: (e: MouseEvent) => void;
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
