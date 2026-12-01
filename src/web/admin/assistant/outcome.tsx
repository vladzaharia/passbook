import type { AssistantRun } from '@/shared/contracts/assistant.ts';
import { AI_UI, aiCapped, aiStoppedBody } from '../../../shared/copy/assistant-ui.ts';
import { Button, StateView, TechnicalDetails } from '../../ui/index.ts';

type Copy = { title: string; body: string; blueprint?: boolean; edit?: boolean; retry?: boolean };

function copyOf(run: AssistantRun): Copy {
  switch (run.status) {
    case 'capped':
      return {
        title: AI_UI.capped.title,
        body: aiCapped(run.credits.charged),
        edit: true,
        retry: true,
      };
    case 'cancelled':
      return {
        title: AI_UI.stopped.title,
        body: aiStoppedBody(run.credits.charged),
        edit: true,
        retry: true,
      };
    case 'refused':
      return { ...AI_UI.refused, edit: true };
    case 'killed':
      return { ...AI_UI.killed, blueprint: true };
    case 'question':
      return { title: AI_UI.question.title, body: run.interim ?? '', edit: true };
    default:
      return { ...AI_UI.failed, edit: true, retry: true };
  }
}

/** A run that ended without a pass: what happened, what it cost, and the way on. */
export function Outcome({
  run,
  onRetry,
  onEdit,
  onBlueprint,
  onConfirmLinks,
  confirming = false,
}: {
  run: AssistantRun;
  onRetry: () => void;
  onEdit: () => void;
  onBlueprint: () => void;
  onConfirmLinks?: () => void;
  confirming?: boolean;
}) {
  const held = run.status === 'question' && run.links.length > 0 && onConfirmLinks !== undefined;
  const c = held ? { title: AI_UI.links.title, body: AI_UI.links.line, edit: true } : copyOf(run);
  const failed =
    run.status === 'failed' || run.status === 'upstream_error' || run.status === 'crashed';
  return (
    <StateView
      size="panel"
      state={failed ? 'failed' : 'empty'}
      art="wallet"
      artState="lost"
      mood="sad"
      title={c.title}
      line={c.body || undefined}
      alert={failed}
      action={
        <div className="flex flex-col items-center gap-4">
          {held ? (
            <ul
              aria-label={AI_UI.links.label}
              className="m-0 flex w-full max-w-md list-none flex-col gap-1.5 p-0"
            >
              {run.links.map((link) => (
                <li
                  key={link}
                  className="break-all rounded-md border border-border bg-surface-sunken px-3 py-2 text-start font-mono text-xs text-fg-strong"
                >
                  {link}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap justify-center gap-2">
            {held ? (
              <Button loading={confirming} onClick={onConfirmLinks}>
                {AI_UI.links.add}
              </Button>
            ) : null}
            {c.retry ? <Button onClick={onRetry}>{AI_UI.tryAgain}</Button> : null}
            {c.edit ? (
              <Button variant={c.retry || held ? 'outline' : 'primary'} onClick={onEdit}>
                {AI_UI.editDescription}
              </Button>
            ) : null}
            {c.blueprint ? <Button onClick={onBlueprint}>{AI_UI.blueprint}</Button> : null}
          </div>
        </div>
      }
    >
      {failed ? (
        <TechnicalDetails
          items={[
            { label: 'Status', value: run.status, mono: true },
            ...(run.phase ? [{ label: 'Step', value: AI_UI.phases[run.phase] }] : []),
            { label: 'Run', value: run.id, mono: true, copy: true },
          ]}
        />
      ) : null}
    </StateView>
  );
}
