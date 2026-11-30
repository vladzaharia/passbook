import { useNavigate } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isApiError } from '../../lib/errors.ts';
import { useOrgScope } from '../../lib/org-filter.tsx';
import { useOrgOptions } from '../../lib/search.ts';
import {
  toast,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
  useWizard,
  WizardFrame,
} from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import { fromRows, type MappingRow } from '../mapping/mapping.ts';
import { targetsOf } from '../mapping/mapping-editor.tsx';
import { describeSchema, flatFields } from '../passes/schema-form/index.ts';
import { useTemplate } from '../templates/api.ts';
import { useConnector, useConnectors } from './api.ts';
import { ConnectorStep } from './connector-picker.tsx';
import { buildTiles, type ConnectorTile, OUTBOUND, tileKey } from './connector-tiles.ts';
import { createErrors, ReviewNotes } from './create-review.tsx';
import { PASSBOOK_STEPS } from './create-wizard-steps.ts';
import { useUploadDraft } from './files/use-upload-draft.ts';
import { takeConnectionPrefill, wizardStart } from './import-handoff.ts';
import { type Lifecycle, lifecycleError } from './lifecycle-fields.tsx';
import { useRestSample } from './rest/use-mapping-seed.ts';
import { useRecipeSetup } from './setup-api.ts';
import { useConnectionCreation } from './use-connection-creation.ts';
import { useCreatedRedirect } from './use-created-redirect.ts';
import { useWizardRecipe } from './use-wizard-recipe.ts';
import { WizardBody } from './wizard-body.tsx';
import { useWizardConfig } from './wizard-config.ts';
import { WizardCrumbs } from './wizard-page.tsx';
import { connectionSections, WizardAside } from './wizard-review.tsx';
import type { ConfigDraft } from './wizard-steps.tsx';
import { useTestOutcome } from './wizard-test.tsx';

type StepId = (typeof PASSBOOK_STEPS)[number]['id'];

const DEFAULT_LIFE: Lifecycle = {
  mode: 'poll',
  intervalMinutes: '',
  holderEmailField: '',
  defaultTemplateId: '',
  autoCreate: false,
  autoEmail: false,
  onMissing: 'flag',
  voidWhen: [],
};

/** `source` preselects a tile (a sender's id, a connector type or `custom`) and skips the pick. */
export function CreateConnectionWizard({ source }: { source?: string | undefined } = {}) {
  const navigate = useNavigate();
  const { orgId, setOrgId, membership } = useOrgScope();
  // Bind asynchronous results to this principal and visit to an organization.
  const userId = membership?.userId;
  const scopeToken = useMemo(() => ({ orgId, userId }), [orgId, userId]);
  const currentScope = useRef(scopeToken);
  currentScope.current = scopeToken;
  const orgs = useOrgOptions();
  const connectors = useConnectors(orgId);
  // From an import's "Keep this sheet in sync": the sheet connector, its link and the import's mapping.
  const [start] = useState(() => wizardStart(takeConnectionPrefill(), DEFAULT_LIFE));
  const [type, setType] = useState<string | undefined>(start.type);
  const [draft, setDraft] = useState<ConfigDraft>(start.draft);
  const [test, onTested] = useTestOutcome({
    orgId,
    scope: scopeToken,
    current: currentScope,
    type,
    draft,
  });
  const [rows, setRows] = useState<MappingRow[]>(start.rows);
  const [life, setLife] = useState<Lifecycle>(start.life);
  const [createdResult, setCreated] = useState<{
    id: string;
    url: string | null;
    secret?: string | undefined;
    scope: typeof scopeToken;
  }>();
  const created = createdResult?.scope === scopeToken ? createdResult : undefined;
  const connector = useConnector(type === OUTBOUND ? undefined : type, orgId);
  const templateOrg = membership?.capabilities.includes('templates:read') ? orgId : undefined;
  const template = useTemplate(
    templateOrg ? life.defaultTemplateId || undefined : undefined,
    templateOrg,
  );
  const selectedTemplate =
    templateOrg &&
    template.data &&
    (template.data.orgId === null || template.data.orgId === templateOrg)
      ? template.data
      : undefined;

  const [restSample, setRestSample] = useRestSample(selectedTemplate, rows, setRows, setLife);
  const upload = useUploadDraft({ orgId, setDraft, onSample: setRestSample });
  const dirty =
    !created && type !== OUTBOUND && (Boolean(type) || draft.name !== '' || rows.length > 0);
  const guard = useUnsavedChangesGuard(dirty);

  const info = connector.data;
  const isUpload = info?.capabilities.upload === true;
  const { cfgErrors, secErrors, shownSecrets } = useWizardConfig(info, draft);
  const isPush = type === 'webhook-push';
  const mapped = fromRows(rows);
  const lifeError = lifecycleError(life);
  const sender = useWizardRecipe({ info, draft, setRows, setLife });
  const guide = useRecipeSetup(
    isPush ? ((draft.config.recipe as string | undefined) ?? 'custom') : undefined,
  );
  const provider = guide.data?.provider.name ?? sender.recipe?.label.split(' ')[0] ?? 'Your system';
  const declared = Object.keys(sender.recipe?.outputFields ?? info?.outputFields ?? {});
  const tested = test?.kind === 'result' ? test.result.sample : undefined;
  const sample =
    tested ?? (restSample.length > 0 ? restSample : declared.map((k) => ({ pointer: `/${k}` })));
  const targets = selectedTemplate
    ? targetsOf(flatFields(describeSchema(selectedTemplate.inputSchema)))
    : [];
  const defaultMinutes = info ? Math.round(info.defaults.intervalSeconds / 60) : undefined;

  useEffect(() => {
    const caps = info?.capabilities;
    if (!caps) return;
    setLife((l) => ({ ...l, mode: caps.poll ? 'poll' : caps.webhook ? 'webhook' : 'manual' }));
  }, [info]);

  const catalog = connectors.data?.items;
  const tiles = useMemo(() => (catalog ? buildTiles(catalog) : []), [catalog]);
  const recipeNow = draft.config.recipe as string | undefined;
  const pickTile = (tile: ConnectorTile) => {
    if (tile.key === tileKey(type, recipeNow)) return;
    const hadSender = tileKey(type, recipeNow) !== type;
    setType(tile.type);
    setRestSample([]);
    setDraft((d) => ({
      ...d,
      config: tile.recipe ? { recipe: tile.recipe } : {},
      secrets: {},
      signingSecret: '',
    }));
    // A sender seeds the mapping, holder email and void rules; leaving one clears them.
    if (tile.recipe || hadSender) {
      const recipes = catalog?.find((c) => c.type === tile.type)?.recipes;
      sender.seed(recipes?.find((r) => r.id === tile.recipe));
    }
  };

  // Sending out is not a stored connection: its own steps open at the endpoint, on their own URL.
  const goOutbound = () =>
    void navigate({ to: '/admin/connections/new', search: { source: OUTBOUND }, replace: true });

  const create = useConnectionCreation({
    currentScope,
    life,
    type,
    draft,
    shownSecrets,
    mapping: mapped.mapping,
    fileId: isUpload ? upload.file?.id : undefined,
    onCreated: setCreated,
  });

  useCreatedRedirect(created, isPush);

  const currentCreate = create.variables?.scope === scopeToken;
  const serverFields = currentCreate && isApiError(create.error) ? create.error.fields : {};
  const crumbs = [{ label: 'Connections', to: '/admin/connections' }, { label: 'New' }];
  const noMappings = rows.length === 0;
  const blockCreate = life.autoCreate && (!life.defaultTemplateId || noMappings);
  const outbound = type === OUTBOUND;
  const orgList = orgs.data?.items ?? [];
  const orgName = orgList.find((o) => o.id === orgId)?.name ?? '—';

  const wizard = useWizard<StepId>({
    steps: PASSBOOK_STEPS.map((s, i) => ({ ...s, ...(outbound && i > 0 ? { skip: true } : {}) })),
    errors: createErrors({
      orgId,
      type,
      name: draft.name,
      config: { ...cfgErrors, ...secErrors },
      missingFile: isUpload && !upload.file,
      mapping: mapped.errors,
      lifeError,
      blockCreate,
    }),
    hints: { connector: 'Pick a source.', review: 'Add a template and mappings.' },
    fieldStep: {},
    onFinish: async () => {
      if (outbound) return goOutbound();
      if (!orgId) return;
      try {
        await create.mutateAsync({ orgId, scope: scopeToken });
      } catch (error) {
        if (currentScope.current !== scopeToken) return;
        if (isApiError(error) && Object.keys(error.fields).length > 0) wizard.go('config');
        else toast.error(error, 'Could not create the connection');
      }
    },
  });
  const { id: step } = wizard;
  const showErrors = Object.keys(wizard.errors).length > 0;

  // The first step: a prefill (an import's "Keep in sync") may open further on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on mount
  useLayoutEffect(() => {
    const at = PASSBOOK_STEPS[start.step]?.id;
    if (at && start.step > 0) wizard.jump(at);
  }, []);

  // A link names its source: pick it and start at Setup, the step after the one choice.
  const sourced = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the tiles arrive
  useEffect(() => {
    if (!source || sourced.current || type || tiles.length === 0) return;
    sourced.current = true;
    const tile = tiles.find((t) => t.key === (source === 'custom' ? 'webhook-push' : source));
    if (!tile) return;
    pickTile(tile);
    wizard.jump('config');
  }, [tiles]);

  return (
    <>
      <WizardCrumbs title="New connection" crumbs={crumbs} />
      <WizardFrame
        title="New connection"
        wizard={wizard}
        finishLabel={outbound ? 'Next' : noMappings ? 'Create without mappings' : 'Create'}
        busy={(currentCreate && create.isPending) || Boolean(created)}
        review={{
          step: 'review',
          sections: connectionSections({
            orgName,
            connector: info,
            name: draft.name,
            life,
            templateName: selectedTemplate?.name,
            mappings: Object.keys(mapped.mapping).length,
            defaultMinutes,
            upload: isUpload,
          }),
          onEdit: wizard.go,
          preview: (
            <ReviewNotes
              noMappings={noMappings}
              autoCreate={life.autoCreate}
              blocked={blockCreate}
            />
          ),
          ...(isPush
            ? {
                note: `Next: add the webhook in ${provider}. Nothing is issued until its first event.`,
              }
            : {}),
        }}
        aside={
          step === 'connector' ? undefined : (
            <WizardAside
              connector={info}
              sender={sender.recipe}
              sample={sample}
              step={wizard.index}
            />
          )
        }
        asideLabel="Connector"
        onCancel={() => void navigate({ to: '/admin/connections' })}
      >
        {step === 'connector' ? (
          <ConnectorStep
            tiles={tiles}
            loading={connectors.isPending}
            type={type}
            recipe={recipeNow}
            onPick={pickTile}
            onCommit={wizard.next}
            orgs={orgId ? null : orgList}
            orgId={orgId}
            onOrg={setOrgId}
            showErrors={showErrors}
          />
        ) : null}
        {step === 'connector' && connectors.isError ? (
          <QueryFailed
            subject="connectors"
            compact
            error={connectors.error}
            onRetry={() => connectors.refetch()}
          />
        ) : null}
        <WizardBody
          step={wizard.index}
          info={info}
          connector={connector}
          orgId={orgId}
          draft={draft}
          setDraft={setDraft}
          showErrors={showErrors}
          serverFields={serverFields}
          test={test}
          onTested={onTested}
          life={life}
          setLife={setLife}
          lifeError={lifeError}
          templateOrg={templateOrg}
          rows={rows}
          setRows={setRows}
          mapped={mapped}
          sample={sample}
          targets={targets}
          cfgErrors={cfgErrors}
          defaultMinutes={defaultMinutes}
          isUpload={isUpload}
          upload={upload}
          onSample={setRestSample}
        />
      </WizardFrame>
      <UnsavedChangesDialog blocker={guard} />
    </>
  );
}
