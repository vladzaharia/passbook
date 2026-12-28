import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type CarrierStock, CarrierStockSchema } from '@/shared/contracts/carriers.ts';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { api } from '@/web/lib/api.ts';
import { getMode, useMode } from '@/web/lib/mode.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { membershipsQuery, sessionQuery, useSession } from '@/web/lib/session.ts';
import { runFresh } from '@/web/lib/step-up.ts';
import { Button, Card, CardHeader, Dialog, DialogContent, SkeletonRows } from '@/web/ui/index.ts';
import { canMutatePass } from '../api.ts';
import { ExportAssignment } from './export-assignment.tsx';
import { StockForm } from './stock-form.tsx';

type Props = { pass: PassDetailDto; readOnly: boolean; zone: string };

export function StockCard({ pass, readOnly, zone }: Props) {
  const mode = useMode();
  const { membership } = useOrgScope();
  if (
    readOnly ||
    mode !== 'test' ||
    pass.mode !== 'test' ||
    pass.status !== 'active' ||
    pass.removedAt != null ||
    pass.channels?.nfc.on === false ||
    membership?.orgId !== pass.orgId ||
    !membership.capabilities.includes('org:manage')
  )
    return null;
  return (
    <StockPanel
      key={`${membership.userId}:${pass.orgId}:${pass.id}`}
      userId={membership.userId}
      canExport={membership.capabilities.includes('passes:operate')}
      pass={pass}
      zone={zone}
    />
  );
}

function StockPanel({
  pass,
  userId,
  zone,
  canExport,
}: Omit<Props, 'readOnly'> & { userId: string; canExport: boolean }) {
  const { authed } = useSession();
  const [open, setOpen] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const [stock, setStock] = useState<CarrierStock>();
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState<string[]>([]);
  const client = useQueryClient();
  const base = `/api/v1/nfc/orgs/${encodeURIComponent(pass.orgId)}/carriers`;
  const current = () => getMode() === 'test' && canMutatePass(client, pass, userId);

  const currentExport = () => {
    const session = client.getQueryData(sessionQuery.queryKey);
    return (
      current() &&
      session?.authenticated === true &&
      session.amr === 'oidc' &&
      !!client
        .getQueryData(membershipsQuery.queryKey)
        ?.items.some(
          (m) =>
            m.orgId === pass.orgId &&
            m.userId === userId &&
            !m.revokedAt &&
            m.capabilities.includes('org:manage') &&
            m.capabilities.includes('passes:operate'),
        )
    );
  };

  const close = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setOpen(false);
    setPage([]);
    setStock(undefined);
    setFailed(false);
  }, []);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) close();
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      controller.current?.abort();
    };
  }, [close]);
  async function load(next: string[] = []) {
    const cursor = next.at(-1);
    controller.current?.abort();
    const task = new AbortController();
    controller.current = task;
    setStock(undefined);
    setFailed(false);
    await runFresh(
      async () => {
        if (task.signal.aborted) return;
        if (!current()) return close();
        setOpen(true);
        try {
          const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
          const data = await api.get(
            `${base}/stock/${encodeURIComponent(pass.id)}${query}`,
            CarrierStockSchema,
            { signal: task.signal },
          );
          if (task.signal.aborted) return;
          if (!current()) return close();
          setStock(data);
          setPage(next);
        } catch {
          if (!task.signal.aborted) setFailed(true);
        }
      },
      { label: 'Review Test cards' },
    );
  }

  return (
    <Card>
      <CardHeader
        title="Test cards"
        actions={
          <>
            {canExport && authed?.amr === 'oidc' && authed.user.id === userId ? (
              <ExportAssignment key={pass.templateId} pass={pass} current={currentExport} />
            ) : null}
            <Button size="sm" variant="outline" onClick={() => void load()}>
              Issue card
            </Button>
          </>
        }
      />
      {open ? (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!value) close();
          }}
        >
          {stock && controller.current ? (
            <StockForm
              stock={stock}
              pass={pass}
              base={base}
              zone={zone}
              signal={controller.current.signal}
              close={close}
              current={current}
              previous={page.length ? () => void load(page.slice(0, -1)) : undefined}
              next={
                stock.nextCursor
                  ? () => void load([...page, stock.nextCursor as string])
                  : undefined
              }
            />
          ) : (
            <DialogContent title="Issue Test card">
              {failed ? (
                <div className="grid gap-3">
                  <p role="alert">Cards unavailable</p>
                  <Button onClick={() => void load()}>Retry</Button>
                </div>
              ) : (
                <SkeletonRows rows={2} label="Loading cards" />
              )}
            </DialogContent>
          )}
        </Dialog>
      ) : null}
    </Card>
  );
}
