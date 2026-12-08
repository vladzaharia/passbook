import { Link } from '@tanstack/react-router';
import type { AccessRequestDetail } from '@/shared/contracts/access-requests.ts';
import { ACCESS_REQUESTS_COPY as COPY } from '@/shared/copy/access-requests.ts';
import { StatusPill } from '@/web/ui/index.ts';
import { useOfferedPlanIds } from '../users/invite/offered-plans.ts';

/** What the console already knows about the sender: a user, a matching org, a plan it does not offer. */
export function RequestFlags({ request }: { request: AccessRequestDetail }) {
  const offered = useOfferedPlanIds();
  const { userId, orgs } = request.flags;
  const planUnknown =
    request.plan !== 'unsure' && offered.data !== undefined && !offered.data.includes(request.plan);
  if (!userId && orgs.length === 0 && !planUnknown) return null;
  return (
    <ul aria-label="Flags" className="flex flex-wrap gap-2">
      {userId ? (
        <li>
          <Link to="/admin/platform/users/$userId" params={{ userId }} className="cursor-pointer">
            <StatusPill status="info" tone="info">
              {COPY.flags.isUser}
            </StatusPill>
          </Link>
        </li>
      ) : null}
      {orgs.map((o) => (
        <li key={o.id}>
          <Link
            to="/admin/platform/orgs/$orgId"
            params={{ orgId: o.id }}
            className="cursor-pointer"
          >
            <StatusPill status="info" tone="info">
              {COPY.flags.orgMatch} {o.name}
            </StatusPill>
          </Link>
        </li>
      ))}
      {planUnknown ? (
        <li>
          <StatusPill status="warning" tone="warning">
            {COPY.flags.planUnknown}
          </StatusPill>
        </li>
      ) : null}
    </ul>
  );
}
