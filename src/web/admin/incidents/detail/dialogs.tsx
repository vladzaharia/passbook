import { useState } from 'react';
import { INCIDENT_DETAIL } from '@/shared/copy/incidents.ts';
import { Callout, FormDialog, FormField, Input, Textarea, toast } from '@/web/ui/index.ts';
import { type AdminIncident, useEditIncident, useEditIncidentUpdate } from '../queries.ts';
import { BODY_MAX, type OnRefused, type Scope } from './rules.ts';

/** Run a write; when the server refuses it the page is stale, so reload it and still throw. */
async function refusing<T>(run: () => Promise<T>, onRefused: OnRefused, scope?: Scope): Promise<T> {
  try {
    return await run();
  } catch (cause) {
    onRefused(cause, scope);
    throw cause;
  }
}

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRefused: OnRefused;
}

const R = INCIDENT_DETAIL.resolveDialog;

/** Closing text is optional; `submit` gets undefined when it is left empty. */
export function ResolveDialog({
  open,
  onOpenChange,
  onRefused,
  initial,
  submit,
}: DialogProps & {
  /** Text already typed in the composer; else "Resolved.". */
  initial?: string;
  submit: (body: string | undefined) => Promise<unknown>;
}) {
  const start = initial || R.prefill;
  const [text, setText] = useState<string>();
  const value = text ?? start;
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={R.title}
      submitLabel={R.submit}
      submitTone="danger"
      dirty={value !== start}
      notice={<Callout tone="warning">{R.warning}</Callout>}
      onClose={() => setText(undefined)}
      onSubmit={async () => {
        await refusing(() => submit(value.trim() || undefined), onRefused);
        toast.success(R.done);
        onOpenChange(false);
      }}
    >
      <FormField label={R.text}>
        {(p) => (
          <Textarea
            {...p}
            rows={3}
            maxLength={BODY_MAX}
            value={value}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </FormField>
    </FormDialog>
  );
}

const T = INCIDENT_DETAIL.titleDialog;

export function TitleDialog({
  open,
  onOpenChange,
  onRefused,
  incident,
}: DialogProps & { incident: AdminIncident }) {
  const edit = useEditIncident();
  const [text, setText] = useState<string>();
  const value = text ?? incident.title;
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={T.title}
      size="sm"
      submitLabel={T.submit}
      dirty={value !== incident.title}
      onClose={() => setText(undefined)}
      onSubmit={async () => {
        await refusing(
          () => edit.mutateAsync({ id: incident.id, title: value.trim() }),
          onRefused,
          { title: true },
        );
        toast.success(T.done);
        onOpenChange(false);
      }}
    >
      {({ errors, clear }) => (
        <FormField label={T.field} error={errors.title}>
          {(p) => (
            <Input
              {...p}
              maxLength={120}
              value={value}
              onChange={(e) => {
                setText(e.target.value);
                clear('title');
              }}
            />
          )}
        </FormField>
      )}
    </FormDialog>
  );
}

const U = INCIDENT_DETAIL.updateDialog;

/** An update's text only; its status and impact stay as posted. */
export function UpdateDialog({
  open,
  onOpenChange,
  onRefused,
  incidentId,
  update,
}: DialogProps & { incidentId: string; update: { id: string; body: string } | null }) {
  const edit = useEditIncidentUpdate();
  const [text, setText] = useState<string>();
  const value = text ?? update?.body ?? '';
  return (
    <FormDialog
      open={open && update !== null}
      onOpenChange={onOpenChange}
      title={U.title}
      submitLabel={U.submit}
      dirty={value !== update?.body}
      onClose={() => setText(undefined)}
      onSubmit={async () => {
        if (!update) return;
        await refusing(
          () => edit.mutateAsync({ id: incidentId, updateId: update.id, body: value.trim() }),
          onRefused,
          { updateId: update.id },
        );
        toast.success(U.done);
        onOpenChange(false);
      }}
    >
      {({ errors, clear }) => (
        <FormField label={U.field} error={errors.body}>
          {(p) => (
            <Textarea
              {...p}
              rows={4}
              maxLength={BODY_MAX}
              value={value}
              onChange={(e) => {
                setText(e.target.value);
                clear('body');
              }}
            />
          )}
        </FormField>
      )}
    </FormDialog>
  );
}
