import { History, Undo2 } from 'lucide-react';
import type { z } from 'zod';
import type { TemplateDetailSchema } from '@/shared/contracts/templates.ts';
import { AI_CHANGE } from '../../../shared/copy/assistant-ui.ts';
import { formatDateTimeIn } from '../../lib/format.ts';
import { Badge, Button, StateView, toast } from '../../ui/index.ts';
import { versionNumber } from '../templates/versions.ts';
import { useRestoreVersion, useTemplateHistory } from './change-api.ts';

type Template = z.infer<typeof TemplateDetailSchema>;

/** Every saved version, newest first; Restore saves an older one as a new version. */
export function ChangeHistory({
  template: t,
  orgId,
  timeZone,
}: {
  template: Template;
  orgId: string;
  timeZone: string;
}) {
  const restore = useRestoreVersion(t.id, orgId);
  const history = useTemplateHistory(t.id, orgId);
  const byVersion = new Map((history.data?.versions ?? []).map((h) => [h.version, h]));
  const rows = [...t.versions].sort((a, b) => b.createdAt - a.createdAt);
  const current = t.headVersion ?? rows[0]?.version ?? null;
  if (rows.length === 0)
    return <StateView size="inline" state="empty" art="template" title={AI_CHANGE.empty} />;
  return (
    <ol aria-label={AI_CHANGE.history} className="m-0 flex list-none flex-col gap-1 p-0">
      {rows.map((v) => {
        const n = versionNumber(t, v.version);
        const here = v.version === current;
        const ai = byVersion.get(v.version);
        return (
          <li
            key={v.version}
            className="flex min-h-12 items-start gap-3 rounded-md border border-border px-3 py-2"
          >
            <History aria-hidden className="mt-1 size-4 shrink-0 text-fg-muted" />
            <div className="min-w-0 flex-1">
              <div className="font-mono text-sm font-medium text-fg-strong">v{n ?? '?'}</div>
              <div className="text-xs text-fg-muted">
                {formatDateTimeIn(ai?.appliedAt ?? v.createdAt, timeZone)}
                {ai?.credits != null ? (
                  <span className="whitespace-nowrap"> · {AI_CHANGE.credits(ai.credits)}</span>
                ) : null}
              </div>
              {ai?.prompt ? (
                <p className="m-0 mt-1 break-words text-sm text-fg-strong">{ai.prompt}</p>
              ) : null}
            </div>
            {ai?.restored ? <Badge tone="neutral">{AI_CHANGE.restoredMark}</Badge> : null}
            {here ? (
              <Badge tone="accent">{AI_CHANGE.current}</Badge>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                iconStart={<Undo2 aria-hidden />}
                loading={restore.isPending && restore.variables?.version === v.version}
                disabled={restore.isPending}
                onClick={() =>
                  restore.mutate(
                    { version: v.version, parent: current },
                    {
                      onSuccess: () => toast.success(AI_CHANGE.restored(n ?? 0)),
                      onError: (e) => toast.error(e, AI_CHANGE.restoreFailed),
                    },
                  )
                }
              >
                {AI_CHANGE.restore}
              </Button>
            )}
          </li>
        );
      })}
    </ol>
  );
}
