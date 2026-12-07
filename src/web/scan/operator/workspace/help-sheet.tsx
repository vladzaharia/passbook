import { useContext } from 'react';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { Button } from '../../../ui/button.tsx';
import { Dialog, DialogContent } from '../../../ui/dialog.tsx';
import { DESK_COPY } from '../../practice-ui/desk-copy.ts';
import { DeskViewContext } from '../../practice-ui/desk-signal.tsx';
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
  /** The session may look people up. */
  modes?: boolean;
  /** Look up is showing; `noteable` says it found a person to write a note on. */
  lookUp?: boolean;
  noteable?: boolean;
  /** One pane at a time: Esc in the person goes back to the list. */
  compact?: boolean;
}): SheetRow[] {
  return SHORTCUTS.map((row) => {
    const live =
      !row.when ||
      (row.when === 'record' && facts.record) ||
      (row.when === 'rollCall' && facts.rollCall) ||
      (row.when === 'views' && facts.views > 1) ||
      (row.when === 'walkIn' && facts.walkIn) ||
      (row.when === 'modes' && facts.modes === true);
    let shown: ShortcutRow = row;
    if (row.id === 'views') shown = { ...row, keys: [viewKeys(Math.max(2, facts.views))] };
    if (row.id === 'close' && facts.compact) shown = { ...row, label: H.back };
    return { ...shown, dim: !live };
  }).filter(
    (row) =>
      !((row.when === 'walkIn' || row.when === 'modes') && row.dim) &&
      !(
        facts.lookUp &&
        (row.lookUp === 'never' || (row.lookUp === 'withRecord' && !facts.noteable))
      ),
  );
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
  const { replay } = useContext(DeskViewContext);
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
        {replay ? (
          <Button
            variant="link"
            data-testid="op-help-practice"
            onClick={() => {
              onOpenChange(false);
              replay();
            }}
          >
            {DESK_COPY.offer}
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
