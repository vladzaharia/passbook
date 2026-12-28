import type { Loop } from '../../machine/types.ts';
import { sessionKey } from '../../platform/session-key.ts';
import { PartyDock } from '../../ui/party-dock.tsx';
import type { RecordContext } from './record.tsx';
import { RecordActions } from './record-actions.tsx';
import type { Act, Actions } from './record-model.ts';

export function PartyActions({
  party,
  pending,
  ctx,
  actions,
  busy,
  onRun,
}: {
  party: Extract<Loop, { s: 'member' }> | null;
  pending: boolean;
  ctx: RecordContext;
  actions: Actions;
  busy: boolean;
  onRun: (act: Act) => void;
}) {
  if (party)
    return (
      <div className="op-actions">
        <PartyDock
          key={party.input.id}
          scope={sessionKey(ctx.session)}
          configRev={ctx.session.counts.configRev}
          api={ctx.api}
          runtime={ctx.runtime}
          input={party.input}
          onCounts={(counts) => ctx.machine({ type: 'counts', counts })}
          tagCheck={party.partyTagCheck}
          done={() => ctx.machine({ type: 'dismiss' })}
        />
      </div>
    );
  if (pending) return <p role="status">See desk</p>;
  return <RecordActions actions={actions} busy={busy} onRun={onRun} />;
}
