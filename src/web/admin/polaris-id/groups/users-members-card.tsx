import { PLATFORM_ADMIN_COPY as C } from '@/shared/copy/platform-admin.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { personLabel } from '@/web/lib/format.ts';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EntityAvatar,
  ListRow,
  ListRows,
  SkeletonRows,
  StateView,
} from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { useUsersMembers } from './admin-queries.ts';
import { NoAccount } from './no-account.tsx';

/** Everyone PassBook put in the users group. It follows PassBook access, so there is nothing to edit. */
export function UsersMembersCard() {
  const users = useUsersMembers();
  const items = users.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Card id="users-group">
      <CardHeader title={C.usersTitle} />
      <CardBody>
        {users.isPending ? (
          <SkeletonRows label="Loading users" />
        ) : users.isError ? (
          <QueryFailed
            error={users.error}
            subject="Users"
            onRetry={() => users.refetch()}
            compact
          />
        ) : items.length === 0 ? (
          <StateView size="inline" art={ENTITY.user.art} title={C.noUsers} />
        ) : (
          <div className="flex flex-col gap-3">
            <ListRows label="Users group">
              {items.map((m) => {
                const name = m.userId
                  ? personLabel({ name: m.name, primaryEmail: m.email })
                  : C.unknown;
                return (
                  <ListRow
                    key={m.id}
                    rowId={m.subject}
                    leading={
                      m.userId ? (
                        <EntityAvatar kind="user" id={m.userId} name={name} size={24} />
                      ) : (
                        <ENTITY.user.icon aria-hidden className="size-4 text-fg-muted" />
                      )
                    }
                    title={name}
                    pills={<Badge>{C.source.passbook}</Badge>}
                    meta={
                      m.userId ? (
                        m.name && m.email ? (
                          m.email
                        ) : undefined
                      ) : (
                        <NoAccount subject={m.subject} />
                      )
                    }
                  />
                );
              })}
            </ListRows>
            {users.hasNextPage ? (
              <Button
                size="sm"
                variant="ghost"
                className="self-start"
                loading={users.isFetchingNextPage}
                onClick={() => users.fetchNextPage()}
              >
                {C.more}
              </Button>
            ) : null}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
