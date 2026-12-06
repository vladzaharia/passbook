import { GROUPS_TAB as T } from '@/shared/copy/idp-page.ts';
import { Card, CardBody, CardHeader, KeyValue, Skeleton } from '@/web/ui/index.ts';
import { useSettings } from '../../settings/queries.ts';

const names = (list: string[]): string | null => list.join(', ') || null;

/** The group names that grant console roles at sign-in: read-only, set in Polaris ID. */
export function SignInGroupsCard() {
  const { data } = useSettings('platform');
  const L = T.signInNames;
  return (
    <Card>
      <CardHeader title={T.signIn} />
      <CardBody>
        {data ? (
          <KeyValue
            items={[
              { label: L.platformAdmin, value: names(data.oidc.platformAdminGroup), mono: true },
              { label: L.admin, value: names(data.oidc.adminGroup), mono: true },
              { label: L.developer, value: names(data.oidc.developerGroup), mono: true },
              { label: L.user, value: names(data.oidc.userGroup), mono: true },
              {
                label: L.pinned,
                value:
                  data.oidc.platformAdminPinned > 0
                    ? String(data.oidc.platformAdminPinned)
                    : T.noPins,
              },
              { label: L.consoleRequired, value: data.oidc.consoleGroupRequired ? T.on : T.off },
            ]}
          />
        ) : (
          <Skeleton className="h-40 rounded-md" />
        )}
      </CardBody>
    </Card>
  );
}
