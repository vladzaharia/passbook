import { ADMIN_COPY as C } from '@/shared/copy/platform-admin-pages.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { personLabel } from '@/web/lib/format.ts';
import {
  Badge,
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
import { useUser } from '../../users/queries.ts';
import { useUsersMembers } from './admin-queries.ts';

const shortSubject = (subject: string) =>
  subject.length > 12 ? `${subject.slice(0, 8)}…${subject.slice(-4)}` : subject;

function UserRow({ userId, subject }: { userId: string | null; subject: string }) {
  const user = useUser(userId ?? '');
  const name = user.data ? personLabel(user.data) : null;
  return (
    <ListRow
      rowId={subject}
      leading={
        userId && name ? (
          <EntityAvatar kind="user" id={userId} name={name} size={24} />
        ) : (
          <ENTITY.user.icon aria-hidden className="size-4 text-fg-muted" />
        )
      }
      title={name ?? C.unknown}
      pills={<Badge>{C.source.derived}</Badge>}
      meta={userId ? undefined : <code className="font-mono">{shortSubject(subject)}</code>}
    />
  );
}

/** Everyone PassBook put in the users group. It follows access, so there is nothing to edit. */
export function UsersMembersCard() {
  const users = useUsersMembers();
  const items = users.data?.items ?? [];
  return (
    <Card>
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
          <ListRows label="Users group">
            {items.map((m) => (
              <UserRow key={m.id} userId={m.userId} subject={m.subject} />
            ))}
          </ListRows>
        )}
      </CardBody>
    </Card>
  );
}
