import { useQuery } from '@tanstack/react-query';
import { ScanHelpAdminListSchema, ScanHelpDetailSchema } from '@/shared/contracts/scan-help.ts';
import { SCAN_HELP_COPY } from '@/shared/copy/scan-help.ts';
import { api } from '@/web/lib/api.ts';
import { formatTime } from '@/web/lib/format.ts';
import { Card, CardBody, CardHeader } from '@/web/ui/index.ts';

const keyOf = (sessionId: string) => ['admin', 'scanning', 'help', sessionId] as const;

/** The notes on one request, oldest first. */
function HelpNotes({ id, timeZone }: { id: string; timeZone?: string }) {
  const detail = useQuery({
    queryKey: ['admin', 'scanning', 'help-notes', id],
    queryFn: ({ signal }) => api.get(`/api/v1/scan-help/${id}`, ScanHelpDetailSchema, { signal }),
  });
  const notes = detail.data?.notes ?? [];
  if (!notes.length) return null;
  return (
    <ul className="mt-2 w-full space-y-1 border-l-2 border-border pl-3">
      {notes.map((n) => (
        <li key={n.id} className="text-sm text-fg">
          {n.body}
          <span className="text-xs text-fg-muted">
            {' '}
            {n.by} · {formatTime(n.at, timeZone)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A session's help requests, with their notes. */
export function HelpLog({ sessionId, timeZone }: { sessionId: string; timeZone?: string }) {
  const list = useQuery({
    queryKey: keyOf(sessionId),
    queryFn: ({ signal }) =>
      api.get('/api/v1/scan-help', ScanHelpAdminListSchema, { query: { sessionId }, signal }),
    refetchInterval: 30_000,
  });
  const items = list.data?.items ?? [];
  if (!items.length) return null;
  return (
    <Card>
      <CardHeader title="Help requests" />
      <CardBody>
        <ul className="divide-y divide-border">
          {items.map((r) => (
            <li key={r.id} className="flex min-h-14 flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-fg-strong">
                  {SCAN_HELP_COPY.topicLabel[r.topic]}
                </p>
                <p className="text-xs text-fg-muted">
                  {SCAN_HELP_COPY.stateLabel[r.state]} · {formatTime(r.raisedAt, timeZone)}
                </p>
              </div>
              {r.noteCount ? <HelpNotes id={r.id} timeZone={timeZone} /> : null}
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}
