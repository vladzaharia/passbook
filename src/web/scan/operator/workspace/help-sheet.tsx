import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { Dialog, DialogContent } from '../../../ui/dialog.tsx';
import { keyLabel, SHORTCUTS, type ShortcutRow, viewKeys } from '../keys.ts';
import { Kbd } from './command-field.tsx';
import { useCurrentInputMode } from './input-mode.ts';

const H = OPERATOR_COPY.help;
/** Three columns: Find, Person, and the keys that work anywhere (lists folded in). */
const COLUMNS = [['find'], ['record'], ['lists', 'anywhere']] as const;

export type SheetRow = ShortcutRow & {
  /** The key does nothing in this state: it stays listed, dimmed. */
  dim: boolean;
};

/** Every row, with the ones that do nothing here marked, so the sheet never changes shape. */
export function shortcutsFor(facts: {
  record: boolean;
  rollCall: boolean;
  views: number;
  walkIn: boolean;
}): SheetRow[] {
  return SHORTCUTS.map((row) => {
    const live =
      !row.when ||
      (row.when === 'record' && facts.record) ||
      (row.when === 'rollCall' && facts.rollCall) ||
      (row.when === 'views' && facts.views > 1) ||
      (row.when === 'walkIn' && facts.walkIn);
    const shown = row.id === 'views' ? { ...row, keys: [viewKeys(Math.max(2, facts.views))] } : row;
    return { ...shown, dim: !live };
  }).filter((row) => !(row.when === 'walkIn' && row.dim));
}

/** `?`: every shortcut, from the same table the keys resolve from. */
export function HelpSheet({
  open,
  onOpenChange,
  rows,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rows: readonly SheetRow[];
}) {
  if (useCurrentInputMode() === 'touch') return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={H.title} size="md" className="op-help-dialog">
        <div className="op-help">
          {COLUMNS.map((groups) => (
            <div key={groups.join()} className="op-help-col">
              {groups.map((group) => {
                const list = rows.filter((row) => row.group === group);
                if (!list.length) return null;
                return (
                  <section key={group} aria-label={OPERATOR_COPY.groups[group]}>
                    <h3>{OPERATOR_COPY.groups[group]}</h3>
                    <dl>
                      {list.map((row) => (
                        <div key={row.id} data-dim={row.dim || undefined}>
                          <dt>{row.label}</dt>
                          <dd>
                            {row.keys.map((key) => (
                              <Kbd key={key}>{keyLabel(key)}</Kbd>
                            ))}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                );
              })}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
