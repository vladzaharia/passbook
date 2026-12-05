import { Ban, Building2, Pencil } from 'lucide-react';
import { useState } from 'react';
import { INCIDENT_AUDIENCE, INCIDENT_DETAIL } from '@/shared/copy/incidents.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { formatDateTimeIn, formatStay } from '@/web/lib/format.ts';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  KeyValue,
  type KeyValueItem,
  toast,
} from '@/web/ui/index.ts';
import { componentLabel } from '../labels.ts';
import { type AdminIncident, useWithdrawIncident } from '../queries.ts';
import { OrgsDialog } from './orgs-dialog.tsx';
import { canEditOrgs, EDIT_WINDOW_MS, openedBy } from './rules.ts';

const F = INCIDENT_DETAIL.facts;
const at = (ms: number) => formatDateTimeIn(ms, DEFAULT_TIME_ZONE);

/** The facts of one incident, by state: open, resolved or withdrawn. */
export function FactsCard({
  incident,
  now,
  onRefused,
}: {
  incident: AdminIncident;
  now: number;
  onRefused: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const { resolvedAt, withdrawnAt } = incident;
  const items: KeyValueItem[] = [{ label: F.started, value: at(incident.startedAt) }];
  if (withdrawnAt !== null) items.push({ label: F.withdrawn, value: at(withdrawnAt) });
  else if (resolvedAt === null)
    items.push({ label: F.duration, value: formatStay(now - incident.startedAt) });
  else
    items.push(
      { label: F.resolved, value: at(resolvedAt) },
      { label: F.lasted, value: formatStay(resolvedAt - incident.startedAt) },
      { label: F.titleUntil, value: at(resolvedAt + EDIT_WINDOW_MS) },
    );
  items.push(
    { label: F.openedBy, value: openedBy(incident) },
    { label: F.component, value: componentLabel(incident.component) },
    {
      label: F.audience,
      value:
        incident.audience === 'all' ? (
          INCIDENT_AUDIENCE.all
        ) : (
          <div className="flex flex-col items-start gap-2">
            <ul className="flex flex-wrap gap-1.5">
              {incident.orgs.map((o) => (
                <li key={o.id}>
                  <Badge>
                    <Building2 aria-hidden />
                    {o.name}
                  </Badge>
                </li>
              ))}
            </ul>
            {canEditOrgs(incident) ? (
              <Button
                variant="ghost"
                size="sm"
                iconStart={<Pencil />}
                onClick={() => setEditing(true)}
              >
                {INCIDENT_DETAIL.orgsDialog.title}
              </Button>
            ) : null}
          </div>
        ),
    },
  );
  return (
    <Card>
      <CardHeader title={INCIDENT_DETAIL.factsTitle} />
      <CardBody>
        <KeyValue items={items} />
      </CardBody>
      {canEditOrgs(incident) ? (
        <OrgsDialog
          open={editing}
          onOpenChange={setEditing}
          onRefused={onRefused}
          incident={incident}
        />
      ) : null}
    </Card>
  );
}

const W = INCIDENT_DETAIL.withdraw;

/** Takes the incident off every surface, for good. Open and resolved incidents only. */
export function WithdrawCard({
  incident,
  onRefused,
}: {
  incident: AdminIncident;
  onRefused: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const withdraw = useWithdrawIncident();
  if (incident.withdrawnAt !== null) return null;
  return (
    <Card className="border-danger-border">
      <CardHeader title={W.title} />
      <CardBody className="flex flex-col gap-3">
        <p className="text-sm text-fg">{W.line}</p>
        <Button
          variant="outline"
          className="border-danger-border text-danger"
          iconStart={<Ban />}
          onClick={() => setAsking(true)}
        >
          {W.button}
        </Button>
      </CardBody>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={W.confirmTitle}
        description={W.confirmBody(incident.title)}
        confirmLabel={W.confirm}
        destructive
        onConfirm={async () => {
          try {
            await withdraw.mutateAsync(incident.id);
          } catch (cause) {
            onRefused();
            throw cause;
          }
          toast.success(W.done);
        }}
      />
    </Card>
  );
}
