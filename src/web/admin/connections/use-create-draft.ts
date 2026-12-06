import { useEffect, useMemo, useRef, useState } from 'react';
import type { RecipeId } from '@/shared/contracts/connections.ts';
import { onMissingWorks } from '@/shared/contracts/connections-on-missing.ts';
import { useOrgScope } from '../../lib/org-filter.tsx';
import { useOrgOptions } from '../../lib/search.ts';
import { fromRows, type MappingRow } from '../mapping/mapping.ts';
import { targetsOf } from '../mapping/mapping-editor.tsx';
import { describeSchema, flatFields } from '../passes/schema-form/index.ts';
import { cleanValues } from '../passes/schema-form/schema-values.ts';
import { useConnector, useConnectors } from './api.ts';
import { nestValues } from './config-schema.ts';
import { buildTiles, type ConnectorTile, OUTBOUND, tileKey } from './connector-tiles.ts';
import type { SecretOrigin } from './create-wizard-steps.ts';
import { useUploadDraft } from './files/use-upload-draft.ts';
import { takeConnectionPrefill, wizardStart } from './import-handoff.ts';
import { type Lifecycle, lifecycleError, withOnMissing } from './lifecycle-fields.tsx';
import { useWizardObjects } from './objects-step.tsx';
import { useRestSample } from './rest/use-mapping-seed.ts';
import { useRecipeSetup } from './setup-api.ts';
import { useSelectedTemplate } from './use-selected-template.ts';
import { useWizardRecipe } from './use-wizard-recipe.ts';
import { useWizardConfig } from './wizard-config.ts';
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

/**
 * Everything the New connection wizard collects, and what the source and the recipe make of it.
 * No steps and no JSX: the wizard reads this and decides what blocks Next.
 */
export function useCreateDraft(source: string | undefined, onPicked: () => void) {
  const { orgId, setOrgId, membership } = useOrgScope();
  // Bind asynchronous results to this principal and visit to an organization.
  const userId = membership?.userId;
  const scope = useMemo(() => ({ orgId, userId }), [orgId, userId]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const orgs = useOrgOptions();
  const connectors = useConnectors(orgId);
  // From an import's "Keep this sheet in sync": the sheet connector, its link and the import's mapping.
  const [start] = useState(() => wizardStart(takeConnectionPrefill(), DEFAULT_LIFE));
  const [type, setType] = useState<string | undefined>(start.type);
  const [draft, setDraft] = useState<ConfigDraft>(start.draft);
  const [test, onTested] = useTestOutcome({ orgId, scope, current: currentScope, type, draft });
  const [rows, setRows] = useState<MappingRow[]>(start.rows);
  const [lifeState, setLife] = useState<Lifecycle>(start.life);
  const keepOnly = !onMissingWorks(
    type ?? '',
    nestValues(cleanValues(draft.config)),
    lifeState.mode,
  );
  const life = useMemo(() => withOnMissing(lifeState, !keepOnly), [lifeState, keepOnly]);
  const [outbound, setOutbound] = useState(false);
  const [deleteOnVoid, setDeleteOnVoid] = useState(false);
  const connector = useConnector(type === OUTBOUND ? undefined : type, orgId);
  const { templateOrg, selectedTemplate } = useSelectedTemplate(
    membership,
    orgId,
    life.defaultTemplateId,
  );
  const [restSample, setRestSample] = useRestSample(selectedTemplate, rows, setRows, setLife);
  const upload = useUploadDraft({ orgId, setDraft, onSample: setRestSample });
  const info = connector.data;
  const picks = useWizardObjects(type === OUTBOUND ? undefined : type, orgId, info);
  const config = useWizardConfig(info, draft);
  // A sender tile fixes a recipe on its connector: the generic webhook or a named one (`shopify`, `stripe`).
  const isPush = type === 'webhook-push' || typeof draft.config.recipe === 'string';
  const sender = useWizardRecipe({ info, draft, setRows, setLife });
  const guide = useRecipeSetup(
    isPush ? ((draft.config.recipe as string | undefined) ?? 'custom') : undefined,
  );
  const origin: SecretOrigin =
    guide.data?.secret.origin ?? sender.recipe?.secretOrigin ?? 'passbook';
  const provider = guide.data?.provider.name ?? sender.recipe?.label.split(' ')[0] ?? 'Your system';
  const mapped = fromRows(rows);
  const declared = Object.keys(sender.recipe?.outputFields ?? info?.outputFields ?? {});
  const tested = test?.kind === 'result' ? test.result.sample : undefined;
  const sample =
    tested ?? (restSample.length > 0 ? restSample : declared.map((k) => ({ pointer: `/${k}` })));
  const targets = selectedTemplate
    ? targetsOf(flatFields(describeSchema(selectedTemplate.inputSchema)))
    : [];

  useEffect(() => {
    const caps = info?.capabilities;
    if (!caps) return;
    setLife((l) => ({ ...l, mode: caps.poll ? 'poll' : caps.webhook ? 'webhook' : 'manual' }));
  }, [info]);

  const catalog = connectors.data?.items;
  const tiles = useMemo(() => (catalog ? buildTiles(catalog) : []), [catalog]);
  const recipeNow = draft.config.recipe as RecipeId | undefined;
  const lockedTile = tiles.find((t) => t.key === tileKey(type, recipeNow) && t.locked);
  const lastPick = useRef<ConnectorTile | undefined>(undefined);
  const pickTile = (tile: ConnectorTile) => {
    lastPick.current = tile;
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

  // A link names its source: pick it and skip the one choice.
  const sourced = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the tiles arrive
  useEffect(() => {
    if (!source || sourced.current || type || tiles.length === 0) return;
    sourced.current = true;
    const tile = tiles.find((t) => t.key === (source === 'custom' ? 'webhook-push' : source));
    if (!tile) return;
    pickTile(tile);
    onPicked();
  }, [tiles]);

  return {
    scope,
    currentScope,
    orgId,
    setOrgId,
    membership,
    orgs,
    connectors,
    start,
    type,
    draft,
    setDraft,
    test,
    onTested,
    rows,
    setRows,
    life,
    setLife,
    outbound,
    setOutbound,
    deleteOnVoid,
    setDeleteOnVoid,
    connector,
    info,
    templateOrg,
    selectedTemplate,
    setRestSample,
    upload,
    picks,
    config,
    isPush,
    sender,
    origin,
    provider,
    mapped,
    sample,
    targets,
    tiles,
    recipeNow,
    lockedTile,
    lastPick,
    pickTile,
    keepOnly,
    lifeError: lifecycleError(life),
    defaultMinutes: info ? Math.round(info.defaults.intervalSeconds / 60) : undefined,
  };
}
