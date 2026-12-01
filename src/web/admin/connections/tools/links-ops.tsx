import { useState } from 'react';
import { errorMessage } from '../../../lib/errors.ts';
import { Badge } from '../../../ui/badge.tsx';
import { Button } from '../../../ui/button.tsx';
import { FormField } from '../../../ui/field.tsx';
import { Input } from '../../../ui/input.tsx';
import { toast } from '../../../ui/toaster.tsx';
import { useConnectionToolsApi, useToolQuery, useToolWrite } from './api.ts';

/** A connection's links and outbound ops, with a test link to add and a failed op to retry. */
export function LinksOps({ id }: { id: string }) {
  const api = useConnectionToolsApi();
  const links = useToolQuery('links', id, api.links);
  const ops = useToolQuery('ops', id, api.ops);
  const [form, setForm] = useState({ objectType: '', externalId: '', localId: '' });
  const add = useToolWrite('links', () => api.addLink(id, form));
  const unlink = useToolWrite('links', (linkId: string) => api.unlink(id, linkId));
  const retry = useToolWrite('ops', (opId: string) => api.retryOp(id, opId));
  const fail = (e: unknown) => toast.error(e, 'Could not finish');
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: e.target.value });
  return (
    <div className="flex flex-col gap-6">
      <section aria-label="Links" className="flex flex-col gap-3">
        <h2 className="text-base font-semibold text-fg-strong">Links</h2>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate(undefined, { onError: fail });
          }}
        >
          <FormField label="Object type">
            {(c) => <Input {...c} value={form.objectType} onChange={set('objectType')} />}
          </FormField>
          <FormField label="Vendor id">
            {(c) => <Input {...c} value={form.externalId} onChange={set('externalId')} />}
          </FormField>
          <FormField label="Pass id">
            {(c) => <Input {...c} value={form.localId} onChange={set('localId')} />}
          </FormField>
          <Button type="submit" disabled={add.isPending}>
            Add test link
          </Button>
        </form>
        {links.isError ? <p role="alert">{errorMessage(links.error)}</p> : null}
        <ul className="divide-y divide-border">
          {(links.data?.items ?? []).map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="font-mono">{l.externalId}</span>
              <Badge>{l.role === 'primary' ? 'Primary' : l.objectType}</Badge>
              {l.state === 'tombstoned' ? <Badge tone="warning">Tombstoned</Badge> : null}
              <Button
                variant="outline"
                className="ml-auto"
                onClick={() => unlink.mutate(l.id, { onError: fail })}
              >
                Unlink
              </Button>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Ops" className="flex flex-col gap-3">
        <h2 className="text-base font-semibold text-fg-strong">Ops</h2>
        {ops.isError ? <p role="alert">{errorMessage(ops.error)}</p> : null}
        <ul className="divide-y divide-border">
          {(ops.data?.items ?? []).map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-3 py-2">
              <span>{o.kind}</span>
              <span className="font-mono">{o.objectType}</span>
              <Badge tone={o.state === 'dead' ? 'danger' : 'neutral'}>{o.state}</Badge>
              {o.state === 'dead' ? (
                <Button
                  variant="outline"
                  className="ml-auto"
                  onClick={() => retry.mutate(o.id, { onError: fail })}
                >
                  Retry
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
