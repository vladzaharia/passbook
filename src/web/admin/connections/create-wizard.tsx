import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { isApiError } from '../../lib/errors.ts';
import { useDocumentTitle } from '../../lib/route-focus.tsx';
import {
  Breadcrumbs,
  Callout,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
  useWizard,
  WizardFrame,
} from '../../ui/index.ts';
import { OUTBOUND } from './connector-tiles.ts';
import { WizardAside } from './create-aside.tsx';
import { createResult } from './create-result.tsx';
import { reviewConsequences, reviewSections } from './create-review.tsx';
import { CreateStepBody } from './create-wizard-body.tsx';
import {
  type CreateStepId,
  type PassbookStepId,
  passbookSteps,
  providerSteps,
} from './create-wizard-steps.ts';
import { MODE_LABEL } from './labels.ts';
import { readOnly } from './sync-rules-step.tsx';
import { useAfterCreate } from './use-after-create.ts';
import { useConnectionCreation } from './use-connection-creation.ts';
import { useCreateDraft } from './use-create-draft.ts';

type Created = Parameters<Parameters<typeof useConnectionCreation>[0]['onCreated']>[0];

const LIFECYCLE_FIELDS = new Set([
  'mode',
  'intervalSeconds',
  'holderEmailField',
  'defaultTemplateId',
  'autoCreate',
  'autoEmail',
  'onMissing',
  'voidWhen',
]);

/** The step that fixes a server field of the create body. */
function stepOfField(field: string): CreateStepId | undefined {
  if (field === 'orgId' || field === 'connectorType') return 'connector';
  if (field === 'name' || field.startsWith('config') || field.startsWith('secrets'))
    return 'config';
  if (field === 'objects') return 'objects';
  if (field.startsWith('mapping')) return 'mapping';
  if (field === 'outbound' || field === 'deleteOnVoid') return 'rules';
  return LIFECYCLE_FIELDS.has(field) ? 'lifecycle' : undefined;
}

const FIELD_STEP: Partial<Record<string, CreateStepId>> = new Proxy(
  {},
  { get: (_, field) => (typeof field === 'string' ? stepOfField(field) : undefined) },
);

/** `source` preselects a tile (a sender's id, a connector type or `custom`) and skips the pick. */
export function CreateConnectionWizard({ source }: { source?: string | undefined } = {}) {
  useDocumentTitle('New connection');
  const navigate = useNavigate();
  const picked = useRef(() => {});
  const d = useCreateDraft(source, () => picked.current());
  const { orgId, type, draft, life, info, mapped, rows } = d;
  const [createdResult, setCreated] = useState<Created>();
  const created = createdResult?.scope === d.scope ? createdResult : undefined;
  const isUpload = info?.capabilities.upload === true;
  const outboundPick = type === OUTBOUND;
  const dirty =
    !created && !outboundPick && (Boolean(type) || draft.name !== '' || rows.length > 0);
  const guard = useUnsavedChangesGuard(dirty);

  // Sending out is not a stored connection: its own steps open at the endpoint, on their own URL.
  const goOutbound = () =>
    void navigate({ to: '/admin/connections/new', search: { source: OUTBOUND }, replace: true });

  const create = useConnectionCreation({
    currentScope: d.currentScope,
    life,
    type,
    draft,
    shownSecrets: d.config.shownSecrets,
    mapping: mapped.mapping,
    fileId: isUpload ? d.upload.file?.id : undefined,
    outbound: d.outbound && !readOnly(info),
    deleteOnVoid: d.deleteOnVoid,
    objects: d.picks.objects,
    onCreated: setCreated,
  });
  const after = useAfterCreate({
    created,
    oauth2: info?.capabilities.auth === 'oauth2',
    isPush: d.isPush,
  });
  const currentCreate = create.variables?.scope === d.scope;
  const serverFields = currentCreate && isApiError(create.error) ? create.error.fields : {};

  const noMappings = rows.length === 0;
  const blockCreate = life.autoCreate && (!life.defaultTemplateId || noMappings);
  const sourceName = d.sender.recipe?.label ?? info?.displayName ?? '';
  const tileLabel = d.tiles.find((t) => t.key === type)?.label;
  const objects = d.picks.objects ?? [];
  const summaries: Partial<Record<PassbookStepId, string | undefined>> = {
    connector: outboundPick ? tileLabel : sourceName || undefined,
    config: draft.name.trim() || undefined,
    objects: objects.length > 0 ? objects.join(', ') : undefined,
    mapping: noMappings ? undefined : `${Object.keys(mapped.mapping).length} mapped`,
    rules: readOnly(info) || !d.outbound ? 'Inbound only' : 'Sends changes',
    lifecycle: MODE_LABEL[life.mode],
  };
  const skip = outboundPick
    ? { config: true, objects: true, mapping: true, rules: true, lifecycle: true, review: true }
    : {};
  const steps = d.isPush
    ? [
        ...passbookSteps(summaries, skip, 'In PassBook'),
        ...providerSteps({
          provider: d.provider,
          origin: d.origin,
          later: `Next, in ${d.provider}`,
        }),
      ]
    : passbookSteps(summaries, skip);

  const errors: Partial<Record<CreateStepId, Record<string, string | undefined>>> = {
    connector: {
      org: orgId ? undefined : 'Choose an organization.',
      connector: type ? undefined : 'Choose a connector.',
      plan: d.lockedTile ? 'Not in your plan.' : undefined,
    },
    config: {
      name: draft.name.trim() ? undefined : 'Name the connection.',
      ...d.config.cfgErrors,
      ...d.config.secErrors,
      file: isUpload && !d.upload.file ? 'Add a file.' : undefined,
    },
    mapping: d.mapped.errors,
    lifecycle: { life: d.lifeError },
    review: { passes: blockCreate ? 'Creating passes needs a template and mappings.' : undefined },
  };
  const w = useWizard<CreateStepId>({
    steps,
    errors,
    hints: {
      connector: 'Choose a source.',
      config: 'Fix the highlighted fields.',
      review: 'Add a template and mappings.',
    },
    fieldStep: FIELD_STEP,
    async onFinish() {
      if (outboundPick) return goOutbound();
      if (!orgId) return;
      const started = d.scope;
      try {
        await create.mutateAsync({ orgId, scope: started });
      } catch (cause) {
        // A failure that lands after the organization changed belongs to the old visit.
        if (d.currentScope.current.orgId !== started.orgId) return;
        throw cause;
      }
    },
  });
  picked.current = () => w.jump('config');
  // An import's "Keep this sheet in sync" arrives with the connector chosen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on mount
  useEffect(() => {
    if (d.start.step > 0) w.jump('config');
  }, []);

  const onCommit = () => {
    const tile = d.lastPick.current;
    if (!tile || tile.locked) return;
    if (tile.type === OUTBOUND) return goOutbound();
    if (orgId) w.jump('config');
    else w.next();
  };

  const own = (id: CreateStepId) =>
    Object.keys(errors[id] ?? {}).some((k) => w.errors[k]) ||
    Object.entries(w.errors).some(([k, v]) => v && stepOfField(k) === id);
  const orgName = d.orgs.data?.items.find((o) => o.id === orgId)?.name ?? '—';
  const review = {
    orgName,
    info,
    name: draft.name,
    life,
    templateName: d.selectedTemplate?.name,
    mapping: mapped.mapping,
    defaultMinutes: d.defaultMinutes,
    upload: isUpload,
    outbound: d.outbound,
    objects,
    provider: d.isPush ? d.provider : undefined,
  };
  const crumbs = [{ label: 'Connections', to: '/admin/connections' }, { label: 'New' }];
  const result =
    created && !d.isPush
      ? createResult({
          name: info?.displayName ?? draft.name,
          review,
          oauth2: info?.capabilities.auth === 'oauth2',
          secretHeld: Boolean(created.secret),
          after,
          onAnother: () => window.location.assign('/admin/connections/new'),
        })
      : undefined;
  return (
    <>
      <Breadcrumbs items={crumbs} className="mb-3" />
      <WizardFrame
        title="New connection"
        wizard={w}
        finishLabel={
          w.formError
            ? 'Try again'
            : outboundPick
              ? 'Set up sending'
              : noMappings
                ? 'Create without mappings'
                : 'Create connection'
        }
        busy={Boolean(created)}
        result={result}
        notice={
          w.id === 'review' && noMappings && !blockCreate ? (
            <Callout tone="warning">No fields are mapped yet.</Callout>
          ) : undefined
        }
        review={{
          step: 'review',
          sections: reviewSections(review),
          onEdit: w.go,
          consequences: reviewConsequences(review),
        }}
        aside={
          w.index === 0 ? undefined : (
            <WizardAside
              connector={info}
              sender={d.sender.recipe}
              sample={d.sample}
              step={w.index}
            />
          )
        }
        asideLabel="Connector"
        onCancel={() => void navigate({ to: '/admin/connections' })}
      >
        <CreateStepBody
          id={w.id}
          d={d}
          shown={own(w.id)}
          serverFields={serverFields}
          onCommit={onCommit}
        />
      </WizardFrame>
      <UnsavedChangesDialog blocker={guard} />
    </>
  );
}
