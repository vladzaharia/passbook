import {
  Camera,
  Check,
  Eye,
  IdCard,
  Lock,
  LogOut,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  StickyNote,
  Users,
  Zap,
} from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { Button } from '../../../ui/button.tsx';
import { Kbd } from '../workspace/command-field.tsx';
import { useCurrentInputMode } from '../workspace/input-mode.ts';
import type { Act, Actions } from './record-model.ts';

/** The key command an action's cap stands for: `flashKey` finds the cap by it. */
const COMMAND: Record<NonNullable<Act['key']>, string> = {
  Enter: 'primary',
  N: 'note',
  P: 'photo',
  O: 'out',
};

const ICON: Record<Act['icon'], ReactNode> = {
  check: <Check aria-hidden />,
  family: <Users aria-hidden />,
  out: <LogOut aria-hidden />,
  shield: <ShieldCheck aria-hidden />,
  photo: <Camera aria-hidden />,
  note: <StickyNote aria-hidden />,
  value: <Sparkles aria-hidden />,
  again: <RotateCcw aria-hidden />,
  tap: <Zap aria-hidden />,
  pass: <IdCard aria-hidden />,
  search: <Search aria-hidden />,
};
const KEY = { Enter: '↵', O: 'O', N: 'N', P: 'P' } as const;

function ActButton({
  act,
  primary,
  busy,
  onRun,
}: {
  act: Act;
  primary: boolean;
  busy: boolean;
  onRun: (act: Act) => void;
}) {
  const touch = useCurrentInputMode() === 'touch';
  // Keys mode: a narrow bar keeps icon and cap, so the label moves to the name and the tooltip.
  const compact = !primary && !touch && act.key !== undefined;
  const locked = act.lock === 'role' || act.lock === 'max';
  return (
    <Button
      variant={primary ? 'primary' : 'outline'}
      data-testid={`scan-action-${act.id}`}
      data-primary={primary || undefined}
      data-command={act.key ? COMMAND[act.key] : undefined}
      iconStart={locked ? <Lock aria-hidden /> : ICON[act.icon]}
      aria-disabled={locked || busy || undefined}
      aria-keyshortcuts={act.key === 'Enter' ? 'Enter' : act.key}
      {...(compact
        ? { 'aria-label': act.label, title: `${act.label} ${KEY[act.key ?? 'Enter']}` }
        : {})}
      onClick={() => {
        if (!locked && !busy) onRun(act);
      }}
    >
      <span className="op-act-label">{act.label}</span>
      {act.key && !touch ? (
        <span className="op-keycap" aria-hidden>
          <Kbd>{KEY[act.key]}</Kbd>
        </span>
      ) : null}
    </Button>
  );
}

/** The primary first and filled, then up to three more. Locked ones keep their place. */
export function RecordActions({
  actions,
  busy,
  onRun,
}: {
  actions: Actions;
  busy: boolean;
  onRun: (act: Act) => void;
}) {
  if (actions.viewOnly)
    return (
      <div className="op-actions" data-testid="scan-view-only">
        <p className="op-actions-note">
          <Eye aria-hidden /> {OPERATOR_COPY.record.viewOnly}
        </p>
      </div>
    );
  if (!actions.primary && actions.others.length === 0) return null;
  return (
    <div className="op-actions">
      {actions.primary ? (
        <ActButton act={actions.primary} primary busy={busy} onRun={onRun} />
      ) : null}
      {actions.others.map((act) => (
        <Fragment key={act.id}>
          {act.id === 'out' ? <span className="op-act-gap" aria-hidden /> : null}
          <ActButton act={act} primary={false} busy={busy} onRun={onRun} />
        </Fragment>
      ))}
      {actions.reason ? <p className="op-actions-reason">{actions.reason}</p> : null}
    </div>
  );
}
