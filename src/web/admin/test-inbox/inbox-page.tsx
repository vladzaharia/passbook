import { Link } from '@tanstack/react-router';
import { ChevronRight, FlaskConical, Package, Plus } from 'lucide-react';
import { MyEmailListSchema } from '@/shared/contracts/me.ts';
import { api } from '@/web/lib/api.ts';
import { pluralize } from '@/web/lib/format.ts';
import { OrgChooser } from '@/web/ui/layout/org-chooser.tsx';
import { ENTITY } from '../../lib/entities.ts';
import { getMode, setMode } from '../../lib/mode.ts';
import { useOrgScope } from '../../lib/org-filter.tsx';
import { useSession } from '../../lib/session.ts';
import {
  Button,
  Card,
  CardBody,
  EmptyState,
  ErrorState,
  ListRow,
  ListRows,
  LoadMore,
  PageHeader,
  RelTime,
  RowLink,
  SkeletonRows,
  useNow,
} from '../../ui/index.ts';
import { useSettings } from '../settings/queries.ts';
import { EmailPreview } from './email-sheet.tsx';
import { type InboxHost, type InboxIo, useInboxHost } from './host.ts';
import { FailedBadge } from './parts.tsx';
import { useCapturedEmails } from './queries.ts';
import type { InboxSearch } from './search.ts';

function PlatformRetention() {
  const kept = useSettings('platform').data?.items.find(
    (item) => item.key === 'sandbox.purgeDays',
  )?.value;
  return typeof kept === 'number' ? (
    <>Normally kept {pluralize(kept, 'day')}; unresolved sends may be retained longer.</>
  ) : null;
}

const io: InboxIo = {
  accountEmails: (signal) => api.get('/api/v1/me/emails', MyEmailListSchema, { signal }),
  modeNow: getMode,
};

/** The admin's host: the URL's organization and the session client. */
export function useAdminInboxHost(): InboxHost {
  const scope = useOrgScope();
  return useInboxHost(
    { orgId: scope.orgId, membership: scope.membership, ready: !scope.isLoading && !scope.isError },
    io,
  );
}

/** Mail captured in Test mode instead of being delivered to its intended recipient. */
export function InboxPage({
  search,
  onSearch,
}: {
  search: InboxSearch;
  onSearch: (next: InboxSearch) => void;
}) {
  const host = useAdminInboxHost();
  const { mode, orgId, userId, canRead, canOperate } = host;
  const session = useSession();
  const list = useCapturedEmails(host);
  const rows = canRead && mode === 'test' ? (list.data?.pages.flatMap((p) => p.items) ?? []) : [];
  const now = useNow();

  if (mode === 'test' && !orgId) return <OrgChooser />;
  return (
    <>
      <PageHeader
        title="Test inbox"
        description={
          mode === 'test' && session.isAdmin && !session.isError && !session.isFetching ? (
            <PlatformRetention />
          ) : null
        }
      />
      {mode !== 'test' ? (
        <EmptyState
          art="envelope"
          title="Test mode is off"
          action={
            <Button
              variant="outline"
              iconStart={<FlaskConical aria-hidden />}
              onClick={() => setMode('test')}
            >
              Turn on Test mode
            </Button>
          }
        />
      ) : !canRead ? (
        <SkeletonRows label="Loading test inbox" />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.isPending ? (
        <SkeletonRows label="Loading test inbox" />
      ) : rows.length === 0 ? (
        <EmptyState
          art="envelope"
          title="No test emails yet"
          action={
            canOperate ? (
              <Button asChild iconStart={<Plus aria-hidden />}>
                <Link to="/admin/passes/new" search={{ orgId }}>
                  New pass
                </Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <Card>
            <CardBody>
              <ListRows label="Test emails">
                {rows.map((m) => (
                  <ListRow
                    key={m.id}
                    rowId={m.id}
                    leading={
                      m.kind === 'bundle' ? (
                        <Package aria-hidden />
                      ) : (
                        <ENTITY.pass.icon aria-hidden />
                      )
                    }
                    title={
                      <RowLink
                        to="/admin/test-inbox"
                        search={{ email: m.id, orgId }}
                        aria-label={`Open ${m.subject}`}
                        data-tour="ti-row"
                      >
                        {m.subject}
                      </RowLink>
                    }
                    trailing={<ChevronRight aria-hidden className="size-4 text-fg-subtle" />}
                    meta={
                      <>
                        {m.failed ? <FailedBadge /> : null}{' '}
                        {m.kind === 'bundle' ? 'Bundle' : 'Pass'} · To {m.to} ·{' '}
                        <RelTime at={m.createdAt} now={now} />
                      </>
                    }
                  />
                ))}
              </ListRows>
            </CardBody>
          </Card>
          <LoadMore query={list} shown={rows.length} noun={['email', 'emails']} scoped />
        </>
      )}
      {search.email && orgId && userId && canRead ? (
        <EmailPreview
          key={search.email}
          id={search.email}
          orgId={orgId}
          userId={userId}
          host={host}
          onClose={() => onSearch({})}
        />
      ) : null}
    </>
  );
}
