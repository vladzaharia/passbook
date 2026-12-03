import { useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RecipeId } from '@/shared/contracts/connections.ts';
import { isApiError } from '../../lib/errors.ts';
import { useOrgScope } from '../../lib/org-filter.tsx';
import { useOrgOptions } from '../../lib/search.ts';
import { IncludedFromView } from '../../ui/included-from.tsx';
import {
  PageHeader,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
  Wizard,
} from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import { fromRows, type MappingRow } from '../mapping/mapping.ts';
import { targetsOf } from '../mapping/mapping-editor.tsx';
import { describeSchema, flatFields } from '../passes/schema-form/index.ts';
import { useConnector, useConnectors } from './api.ts';
import { ConnectorStep } from './connector-picker.tsx';
import { buildTiles, type ConnectorTile, OUTBOUND, tileKey } from './connector-tiles.ts';
import {
  nextLabelOf,
  PASSBOOK_STEPS,
  railSteps,
  type SecretOrigin,
  STEP,
} from './create-wizard-steps.ts';
import { useUploadDraft } from './files/use-upload-draft.ts';
import { takeConnectionPrefill, wizardStart } from './import-handoff.ts';
import { planIncluding } from './included-plan.ts';
import { type Lifecycle, lifecycleError } from './lifecycle-fields.tsx';
import { useWizardObjects } from './objects-step.tsx';
import { useRestSample } from './rest/use-mapping-seed.ts';
import { useRecipeSetup } from './setup-api.ts';
import { readOnly } from './sync-rules-step.tsx';
import { useAfterCreate } from './use-after-create.ts';
import { useConnectionCreation } from './use-connection-creation.ts';
import { useSelectedTemplate } from './use-selected-template.ts';
import { useWizardRecipe } from './use-wizard-recipe.ts';
import { WizardBody } from './wizard-body.tsx';
import { useWizardConfig } from './wizard-config.ts';
import { WizardAside } from './wizard-review.tsx';
import type { ConfigDraft } from './wizard-steps.tsx';
import { useTestOutcome } from './wizard-test.tsx';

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
  const [step, setStep] = useState(start.step);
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
  const [outbound, setOutbound] = useState(false);
  const [deleteOnVoid, setDeleteOnVoid] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [createdResult, setCreated] = useState<{
    id: string;
    url: string | null;
    secret?: string | undefined;
    scope: typeof scopeToken;
  }>();
  const created = createdResult?.scope === scopeToken ? createdResult : undefined;
  const connector = useConnector(type === OUTBOUND ? undefined : type, orgId);
  const { templateOrg, selectedTemplate } = useSelectedTemplate(
    membership,
    orgId,
    life.defaultTemplateId,
  );

  const [restSample, setRestSample] = useRestSample(selectedTemplate, rows, setRows, setLife);
  const upload = useUploadDraft({ orgId, setDraft, onSample: setRestSample });
  const dirty =
    !created && type !== OUTBOUND && (Boolean(type) || draft.name !== '' || rows.length > 0);
  const guard = useUnsavedChangesGuard(dirty);

  const info = connector.data;
  const picks = useWizardObjects(type === OUTBOUND ? undefined : type, orgId, info);
  const isUpload = info?.capabilities.upload === true;
  const { cfgErrors, secErrors, shownSecrets } = useWizardConfig(info, draft);
  // A sender tile fixes a recipe on its connector: the generic webhook or a named one (`shopify`, `stripe`).
  const isPush = type === 'webhook-push' || typeof draft.config.recipe === 'string';
  const mapped = fromRows(rows);
  const lifeError = lifecycleError(life);
  const sender = useWizardRecipe({ info, draft, setRows, setLife });
  const guide = useRecipeSetup(
    isPush ? ((draft.config.recipe as string | undefined) ?? 'custom') : undefined,
  );
  const origin: SecretOrigin =
    guide.data?.secret.origin ?? sender.recipe?.secretOrigin ?? 'passbook';
  const provider = guide.data?.provider.name ?? sender.recipe?.label.split(' ')[0] ?? 'Your system';
  const steps = isPush
    ? railSteps({ provider, origin, locked: false, summary: sender.recipe?.label })
    : [...PASSBOOK_STEPS];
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
  const recipeNow = draft.config.recipe as RecipeId | undefined;
  const lockedTile = tiles.find((t) => t.key === tileKey(type, recipeNow) && t.locked);
  const lockedPlan = lockedTile ? planIncluding(lockedTile.type) : undefined;
  const pickTile = (tile: ConnectorTile) => {
    if (tile.key === tileKey(type, recipeNow)) return;
    const hadSender = tileKey(type, recipeNow) !== type;
    setType(tile.type);
    picks.reset();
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

  // A link names its source: pick it and start at Setup, the step after the one choice.
  const sourced = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the tiles arrive
  useEffect(() => {
    if (!source || sourced.current || type || tiles.length === 0) return;
    sourced.current = true;
    const tile = tiles.find((t) => t.key === (source === 'custom' ? 'webhook-push' : source));
    if (!tile) return;
    pickTile(tile);
    setStep(STEP.connect);
  }, [tiles]);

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
    outbound: outbound && !readOnly(info),
    deleteOnVoid,
    objects: picks.objects,
    onCreated: setCreated,
  });

  const after = useAfterCreate({
    created,
    oauth2: info?.capabilities.auth === 'oauth2',
    isPush,
  });

  const currentCreate = create.variables?.scope === scopeToken;
  const serverFields = currentCreate && isApiError(create.error) ? create.error.fields : {};
  const crumbs = [{ label: 'Connections', to: '/admin/connections' }, { label: 'New' }];
  const noMappings = rows.length === 0;
  const blockCreate = life.autoCreate && (!life.defaultTemplateId || noMappings);

  /** False keeps the step: the Wizard focuses the first error and announces the count. */
  function next(): boolean {
    const invalid = Object.keys(cfgErrors).length + Object.keys(secErrors).length > 0;
    const blocked =
      (step === STEP.source && (!orgId || !type)) ||
      (step === STEP.connect && (!draft.name.trim() || invalid || (isUpload && !upload.file))) ||
      (step === STEP.mapping && Object.keys(mapped.errors).length > 0) ||
      (step === STEP.issuing && Boolean(lifeError));
    if (blocked) {
      setShowErrors(true);
      return false;
    }
    setShowErrors(false);
    if (step === 0 && type === OUTBOUND) {
      goOutbound();
      return true;
    }
    if (step === STEP.review) {
      if (!blockCreate && orgId) create.mutate({ orgId, scope: scopeToken });
      return true;
    }
    setStep((s) => s + 1);
    return true;
  }

  const orgList = orgs.data?.items ?? [];
  const orgName = orgList.find((o) => o.id === orgId)?.name ?? '—';
  return (
    <>
      <PageHeader title="New connection" breadcrumbs={crumbs} />
      <Wizard
        steps={steps}
        current={step}
        onStep={setStep}
        aside={
          step === 0 ? undefined : (
            <WizardAside connector={info} sender={sender.recipe} sample={sample} step={step} />
          )
        }
        asideLabel="Connector"
        onCancel={() => void navigate({ to: '/admin/connections' })}
        onBack={step > 0 ? () => setStep(step - 1) : undefined}
        onNext={next}
        nextLabel={nextLabelOf(step, currentCreate && create.isError, noMappings)}
        nextDisabled={
          (step === 0 && (!type || Boolean(lockedTile))) || (step === STEP.review && blockCreate)
        }
        busy={(currentCreate && create.isPending) || Boolean(created)}
      >
        {step === 0 ? (
          <ConnectorStep
            tiles={tiles}
            loading={connectors.isPending}
            type={type}
            recipe={recipeNow}
            onPick={pickTile}
            onCommit={next}
            orgs={orgId ? null : orgList}
            orgId={orgId}
            onOrg={setOrgId}
            showErrors={showErrors}
          />
        ) : null}
        {step === 0 && lockedTile && lockedPlan && orgId ? (
          <IncludedFromView
            plan={lockedPlan}
            line={`${lockedTile.label} is part of ${lockedPlan.name}.`}
            canManage={Boolean(membership?.capabilities.includes('org:manage'))}
            planHref={`/admin/o/${orgId}/plan`}
          />
        ) : null}
        {step === 0 && connectors.isError ? (
          <QueryFailed
            subject="connectors"
            compact
            error={connectors.error}
            onRetry={() => connectors.refetch()}
          />
        ) : null}
        <WizardBody
          step={step}
          info={info}
          connector={connector}
          orgId={orgId}
          orgName={orgName}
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
          selectedTemplateName={selectedTemplate?.name}
          rows={rows}
          setRows={setRows}
          mapped={mapped}
          sample={sample}
          targets={targets}
          cfgErrors={cfgErrors}
          defaultMinutes={defaultMinutes}
          blockCreate={blockCreate}
          createFailed={currentCreate && create.isError}
          createError={create.error}
          setStep={setStep}
          isUpload={isUpload}
          after={isPush ? provider : undefined}
          upload={upload}
          onSample={setRestSample}
          recipe={recipeNow}
          outbound={outbound}
          objectItems={picks.items}
          objects={picks.objects ?? []}
          onObjects={picks.onObjects}
          onOutbound={setOutbound}
          deleteOnVoid={deleteOnVoid}
          onDeleteOnVoid={setDeleteOnVoid}
          afterCreate={after}
          createdName={created ? draft.name : undefined}
          creating={currentCreate && create.isPending}
          onAnother={() => window.location.assign('/admin/connections/new')}
          onObject={(id) => tiles.filter((t) => t.key === id).forEach((t) => void pickTile(t))}
        />
      </Wizard>
      <UnsavedChangesDialog blocker={guard} />
    </>
  );
}
