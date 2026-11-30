import { Sparkles } from 'lucide-react';
import { useSaveSettings, useSettings } from '@/web/admin/settings/queries.ts';
import {
  Card,
  CardBody,
  CardHeader,
  QueryFailed,
  SkeletonRows,
  Switch,
  toast,
} from '@/web/ui/index.ts';

const KEY = 'assistant.enabled';

/** Org owner and admin: the pass assistant on or off. Off hides every entry point. */
export function AssistantCard({ orgId }: { orgId: string }) {
  const scope = `org:${orgId}`;
  const query = useSettings(scope);
  const save = useSaveSettings(scope);
  const entry = query.data?.items.find((i) => i.key === KEY);
  const on = entry === undefined ? true : entry.value !== false;
  return (
    <Card>
      <CardHeader title="Pass assistant" />
      <CardBody>
        {query.isPending ? (
          <SkeletonRows rows={1} label="Loading settings" />
        ) : query.isError ? (
          <QueryFailed
            compact
            subject="settings"
            error={query.error}
            onRetry={() => query.refetch()}
          />
        ) : (
          <div className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2 text-sm text-fg">
              <Sparkles aria-hidden className="size-4 shrink-0 text-fg-muted" />
              Describe and change passes in words
            </span>
            <Switch
              aria-label="Pass assistant"
              checked={on}
              disabled={save.isPending}
              onCheckedChange={(checked) =>
                save.mutate(
                  { [KEY]: checked },
                  { onError: (error) => toast.error(error, 'Could not save the setting') },
                )
              }
            />
          </div>
        )}
      </CardBody>
    </Card>
  );
}
