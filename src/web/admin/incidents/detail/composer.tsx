import { Check, CircleDot, CircleX, Info, Search, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { z } from 'zod';
import type { IncidentImpactSchema, IncidentStatusSchema } from '@/shared/contracts/status.ts';
import { INCIDENT_DETAIL } from '@/shared/copy/incidents.ts';
import { NOTICE_IMPACT, NOTICE_STATUS } from '@/shared/copy/notices.ts';
import { errorMessage, isApiError } from '@/web/lib/errors.ts';
import { ErrorLine } from '@/web/ui/error-line.tsx';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ChoiceGroup,
  FormField,
  Textarea,
  toast,
} from '@/web/ui/index.ts';
import { type AdminIncident, usePostIncidentUpdate } from '../queries.ts';
import { ResolveDialog } from './dialogs.tsx';
import { overBy } from './rules.ts';

type Status = z.infer<typeof IncidentStatusSchema>;
type Impact = z.infer<typeof IncidentImpactSchema>;

const P = INCIDENT_DETAIL.post;
const STATUS_ICON = {
  investigating: Search,
  identified: CircleDot,
  monitoring: CircleDot,
  resolved: Check,
} as const;
const IMPACT_ICON = { notice: Info, degraded: TriangleAlert, outage: CircleX } as const;

const STATUS_OPTIONS = (['investigating', 'identified', 'monitoring', 'resolved'] as const).map(
  (value) => ({ value, label: NOTICE_STATUS[value], icon: STATUS_ICON[value] }),
);
const IMPACT_OPTIONS = (['notice', 'degraded', 'outage'] as const).map((value) => ({
  value,
  label: NOTICE_IMPACT[value],
  icon: IMPACT_ICON[value],
}));

/** Post an update on an open incident. Choosing Resolved goes through the Resolve dialog. */
export function Composer({
  incident,
  onRefused,
}: {
  incident: AdminIncident;
  /** A refusal means the page is stale: reload it. */
  onRefused: () => void;
}) {
  const post = usePostIncidentUpdate();
  const [status, setStatus] = useState<Status>(incident.status);
  const [impact, setImpact] = useState<Impact>(incident.impact);
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  // INCIDENT_NAMES_ORG: the server names the field, so the message sits under the text.
  const [bodyError, setBodyError] = useState<string>();
  const [resolving, setResolving] = useState(false);
  const over = overBy(text);
  const length = text.trim().length;

  async function send(body: string, to: Status) {
    await post.mutateAsync({ id: incident.id, status: to, impact, body });
  }
  async function submit() {
    setError(undefined);
    setBodyError(undefined);
    if (status === 'resolved') {
      setResolving(true);
      return;
    }
    try {
      await send(text.trim(), status);
      setText('');
      toast.success(P.posted);
    } catch (cause) {
      const field = isApiError(cause) ? cause.fields.body : undefined;
      if (field) setBodyError(field);
      else setError(errorMessage(cause));
      onRefused();
    }
  }

  return (
    <Card>
      <CardHeader
        title={P.title}
        actions={
          <span className="text-xs font-normal text-fg-muted">
            {P.updates(incident.updates.length)}
          </span>
        }
      />
      <CardBody>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (length > 0 && over === 0) void submit();
          }}
        >
          <ChoiceGroup
            idPrefix="incident-status"
            label={P.status}
            layout="tiles"
            columns={2}
            sections={[{ options: STATUS_OPTIONS }]}
            value={status}
            onChange={setStatus}
          />
          <ChoiceGroup
            idPrefix="incident-impact"
            label={P.impact}
            layout="tiles"
            columns={3}
            sections={[{ options: IMPACT_OPTIONS }]}
            value={impact}
            onChange={setImpact}
          />
          <FormField
            label={
              <span className="flex w-full items-baseline justify-between gap-2">
                {P.text}
                <span className="font-normal text-fg-muted tabular-nums">{P.count(length)}</span>
              </span>
            }
            error={over > 0 ? P.over(over) : bodyError}
          >
            {(p) => (
              <Textarea
                {...p}
                rows={3}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setBodyError(undefined);
                }}
              />
            )}
          </FormField>
          {error ? <ErrorLine>{error}</ErrorLine> : null}
          <div className="flex justify-end">
            <Button type="submit" disabled={length === 0 || over > 0} loading={post.isPending}>
              {P.title}
            </Button>
          </div>
        </form>
      </CardBody>
      <ResolveDialog
        open={resolving}
        onOpenChange={setResolving}
        initial={text.trim()}
        onRefused={onRefused}
        submit={async (body) => {
          await send(body ?? INCIDENT_DETAIL.resolveDialog.prefill, 'resolved');
          setText('');
        }}
      />
    </Card>
  );
}
