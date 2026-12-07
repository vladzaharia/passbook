import { FileText, ListChecks, Printer, Users } from 'lucide-react';
import { TRAINING_LIMITS } from '@/shared/contracts/scan-practice.ts';
import { POCKET_ROW_IDS } from '@/shared/contracts/scan-practice-ids.ts';
import { POCKET_ROW_COPY } from '@/shared/copy/scan-practice-cards.ts';
import { CheckboxField, FormField, SegmentedControl, SwitchRow, Textarea } from '@/web/ui/index.ts';
import { SectionHead } from '@/web/ui/section-head.tsx';
import { type KitDraft, type KitStation, STATION } from './print-kit-draft.ts';
import { ROLE_LABEL, toggle } from './print-kit-steps.tsx';

type Set = (patch: Partial<KitDraft>) => void;
type Errors = Partial<Record<string, string>>;

const PAPER = [
  { value: 'letter', label: 'Letter' },
  { value: 'legal', label: 'Legal' },
  { value: 'ledger', label: 'Ledger' },
  { value: 'tabloid', label: 'Tabloid' },
] as const;

/** Live counts for a line-per-row field: lines used and the longest line. Turns red past a limit. */
function Counter({ text, id }: { text: string; id: string }) {
  const rows = text.split('\n').filter((l) => l.trim());
  const longest = Math.max(0, ...text.split('\n').map((l) => l.length));
  const over = rows.length > TRAINING_LIMITS.textLines || longest > TRAINING_LIMITS.textLineChars;
  return (
    <p
      id={id}
      className={`m-0 mt-1 text-right text-xs tabular-nums ${over ? 'text-danger-fg' : 'text-fg-muted'}`}
    >
      {rows.length}/{TRAINING_LIMITS.textLines} lines · longest {longest}/
      {TRAINING_LIMITS.textLineChars}
    </p>
  );
}

export function TextStep({ draft, set, errors }: { draft: KitDraft; set: Set; errors: Errors }) {
  const max = TRAINING_LIMITS.replacedBackRows;
  return (
    <div className="grid gap-6">
      <SectionHead icon={FileText} title="House rules" id="kit-rules">
        <FormField label="House rules" error={errors.houseRules}>
          {(p) => (
            <Textarea
              {...p}
              aria-describedby={`${p['aria-describedby'] ?? ''} kit-rules-count`.trim()}
              value={draft.houseRules}
              onChange={(e) => set({ houseRules: e.target.value })}
            />
          )}
        </FormField>
        <Counter id="kit-rules-count" text={draft.houseRules} />
        <FormField label="Contacts" error={errors.contacts}>
          {(p) => (
            <Textarea
              {...p}
              aria-describedby={`${p['aria-describedby'] ?? ''} kit-contacts-count`.trim()}
              value={draft.contacts}
              onChange={(e) => set({ contacts: e.target.value })}
            />
          )}
        </FormField>
        <Counter id="kit-contacts-count" text={draft.contacts} />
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
