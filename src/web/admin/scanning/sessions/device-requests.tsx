import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { ScanHelpAdminListSchema } from '@/shared/contracts/scan-help.ts';
import { ScanDeviceSignOutSchema } from '@/shared/contracts/scan-session.ts';
import { SCAN_HELP_COPY } from '@/shared/copy/scan-help.ts';
import { startOfDay } from '@/shared/zoned.ts';
import { api } from '@/web/lib/api.ts';
import { signOutDeviceConfirm } from '@/web/lib/confirms-scanner.ts';
import { formatTime, todayKey } from '@/web/lib/format.ts';
import { Badge, Button, ConfirmDialog, QueryFailed, toast } from '@/web/ui/index.ts';

const KEY = ['admin', 'scanning', 'device-requests'] as const;

/** What this staff device asked for or decided today, in the session's time zone. */
export function useDeviceRequests(scannerId: string, timeZone: string) {
  const from = startOfDay(todayKey(timeZone), timeZone);
  return useQuery({
    queryKey: [...KEY, scannerId, from],
    queryFn: ({ signal }) =>
      api.get('/api/v1/scan-help', ScanHelpAdminListSchema, {
        query: { scannerId, from },
        signal,
      }),
    refetchInterval: 15_000,
  });
}

const LIMIT = 50;

export function DeviceRequests({
  scannerId,
  name,
  timeZone,
  canManage,
}: {
  scannerId: string;
  name: string;
  /** The session's zone, else the org's. */
  timeZone: string;
  canManage: boolean;
}) {
  const list = useDeviceRequests(scannerId, timeZone);
  const client = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const signOut = useMutation({
    mutationFn: () =>
      api.post(`/api/v1/scanners/${scannerId}/sign-out`, ScanDeviceSignOutSchema, {}),
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  });
  const all = list.data?.items ?? [];
  const items = all.slice(0, LIMIT);
  return (
    <section className="grid gap-3 border-t border-border pt-4" aria-label="Today's requests">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Today's requests</h2>
        {canManage ? (
          <Button
            variant="outline"
            size="sm"
            iconStart={<LogOut aria-hidden />}
            onClick={() => setConfirm(true)}
          >
            Sign out now
          </Button>
        ) : null}
      </div>
      {list.isError ? (
        <QueryFailed error={list.error} subject="requests" onRetry={() => list.refetch()} compact />
      ) : items.length ? (
        <ul className="grid gap-2">
          {items.map((r) => (
            <li
              key={r.id}
              className="flex min-w-0 items-center justify-between gap-3 text-sm"
              data-testid="device-request"
            >
              <span className="min-w-0 truncate">
                {SCAN_HELP_COPY.topicLabel[r.topic]}
                <span className="ml-2 text-xs text-fg-muted">
                  {formatTime(r.raisedAt, timeZone)}
                </span>
              </span>
              <Badge>{SCAN_HELP_COPY.stateLabel[r.state]}</Badge>
            </li>
          ))}
          {list.data?.nextCursor || all.length > LIMIT ? (
            <li className="text-xs text-fg-muted">Showing the latest {LIMIT}</li>
          ) : null}
        </ul>
      ) : (
        <p className="text-sm text-fg-muted">{list.isPending ? 'Loading' : 'None today'}</p>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        {...signOutDeviceConfirm(name)}
        onConfirm={async () => {
          const out = await signOut.mutateAsync().catch((e: unknown) => {
            toast.error(e, 'Could not sign out');
            throw e;
          });
          if (out.claimsReopened) toast.success(`${out.claimsReopened} requests reopened`);
        }}
      />
    </section>
  );
}
