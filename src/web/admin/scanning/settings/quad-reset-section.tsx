import { useEffect, useState } from 'react';
import {
  QUAD_RESET_COOLDOWN_MS,
  QuadResetReadSchema,
  type QuadResetStatus,
  QuadResetStatusSchema,
} from '@/shared/contracts/quad-code.ts';
import { QUAD_COPY } from '@/shared/copy/quad.ts';
import { useOrgTimeZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { api } from '@/web/lib/api.ts';
import { resetQuadCodesConfirm } from '@/web/lib/confirms.ts';
import { ApiError } from '@/web/lib/errors.ts';
import { formatEventTime } from '@/web/lib/format.ts';
import { Button, Card, CardHeader, ConfirmDialog, toast } from '@/web/ui/index.ts';

const C = QUAD_COPY.reset;
const POLL_MS = 1500;
const path = (orgId: string) => `/api/v1/orgs/${orgId}/quad-codes/reset`;

/** Follows the run to its end, then says so once. */
async function follow(
  orgId: string,
  start: QuadResetStatus,
  onTick: (s: QuadResetStatus) => void,
  alive: () => boolean = () => true,
) {
  let status = start;
  while (status.finishedAt === null && alive()) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const { reset } = await api.get(path(orgId), QuadResetReadSchema);
    if (!reset) break;
    status = reset;
    onTick(status);
  }
  if (!alive()) return;
  if (status.failed > 0) toast.warning(C.kept(status.failed));
  else toast.success(C.done(status.total));
}

/** Reset QuadCodes for the org in the current mode. */
export function QuadResetSection({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [run, setRun] = useState<QuadResetStatus | null>(null);
  const zone = useOrgTimeZone(orgId);
  const [last, setLast] = useState<QuadResetStatus | null>(null);
  const busy = run !== null;
  useEffect(() => {
    let live = true;
    void (async () => {
      const { reset } = await api.get(path(orgId), QuadResetReadSchema);
      if (!live || !reset) return;
      setLast(reset);
      if (reset.finishedAt !== null) return;
      setRun(reset);
      await follow(orgId, reset, setRun, () => live);
      if (live) setRun(null);
    })().catch((cause: unknown) => live && toast.error(cause, C.failed));
    return () => {
      live = false;
    };
  }, [orgId]);
  const opens = last ? last.startedAt + QUAD_RESET_COOLDOWN_MS : 0;
  const line =
    last?.failed && last.finishedAt !== null
      ? C.kept(last.failed)
      : opens > Date.now()
        ? C.cooldown(formatEventTime(opens, zone))
        : null;
  return (
    <Card>
      <CardHeader title={C.section} />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3.5">
        <span className="font-semibold text-fg-strong text-sm">
          {run ? C.running(run.done, run.total) : C.row}
        </span>
        {line && !run && <span className="basis-full text-fg-muted text-sm">{line}</span>}
        <Button variant="secondary" disabled={!canEdit || busy} onClick={() => setOpen(true)}>
          {C.action}
        </Button>
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        {...resetQuadCodesConfirm()}
        onConfirm={async () => {
          const started = await api
            .post(path(orgId), QuadResetStatusSchema)
            .catch((cause: unknown) => {
              if (cause instanceof ApiError && cause.code === 'QUAD_RESET_COOLDOWN') {
                const opens = Date.now() + (cause.retryAfter ?? 3600) * 1000;
                toast.info(C.cooldown(formatEventTime(opens, zone)));
                return null;
              }
              throw cause;
            });
          if (!started) return;
          setRun(started);
          setLast(started);
          void follow(orgId, started, (s) => {
            setRun(s);
            setLast(s);
          })
            .catch((cause: unknown) => toast.error(cause, C.failed))
            .finally(() => setRun(null));
        }}
      />
    </Card>
  );
}
