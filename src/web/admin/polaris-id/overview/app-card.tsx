import { IDP_COPY } from '@/shared/copy/idp.ts';
import { humanizeStatus } from '@/web/lib/status.ts';
import { Badge, Button, Card, CardBody, CardHeader, KeyValue } from '@/web/ui/index.ts';
import { APP_COPY, APP_LABEL as L, PAGE_COPY } from '../copy.ts';
import type { Status } from '../states.tsx';

const roleName = (role: string): string =>
  (IDP_COPY.role as Record<string, string>)[role] ?? humanizeStatus(role);

/** The PassBook app inside Polaris ID: who may sign in to it. */
export function AppCard({ status, onSetup }: { status: Status; onSetup: () => void }) {
  const app = status.client;
  const off = app !== null && (!app.restricted || !app.logo);
  return (
    <Card>
      <CardHeader
        title="Sign-in app"
        actions={
          off ? (
            <Button size="sm" variant="outline" onClick={onSetup}>
              {PAGE_COPY.actions.fixInSetup}
            </Button>
          ) : null
        }
      />
      <CardBody>
        {app ? (
          <KeyValue
            items={[
              { label: L.app, value: `${app.name} · ${app.id}` },
              { label: L.restricted, value: app.restricted ? 'Yes' : 'No' },
              {
                label: L.groups,
                value:
                  app.allowedRoles.length === 0 ? null : (
                    <span className="flex flex-wrap gap-1.5">
                      {app.allowedRoles.map((r) => (
                        <Badge key={r}>{roleName(r)}</Badge>
                      ))}
                    </span>
                  ),
              },
              { label: L.logo, value: app.logo ? 'Set' : 'Not set' },
              { label: L.callbacks, value: String(app.callbacks) },
            ]}
          />
        ) : (
          <p className="text-sm text-fg-muted">
            {status.state === 'ok' ? APP_COPY.notFound : APP_COPY.notRead}
          </p>
        )}
      </CardBody>
    </Card>
  );
}
