import { SkeletonKeyValue } from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import { prefixed } from './config-schema.ts';
import { ConnectorStep } from './connector-picker.tsx';
import type { CreateStepId } from './create-wizard-steps.ts';
import { UploadConfig } from './files/upload-config.tsx';
import { LifecycleFields } from './lifecycle-fields.tsx';
import { LockedTileView } from './locked-tile-view.tsx';
import { OAuthStates } from './oauth-states.tsx';
import { ObjectsStep } from './objects-step.tsx';
import { SyncRulesStep } from './sync-rules-step.tsx';
import type { useCreateDraft } from './use-create-draft.ts';
import { WizardMapping } from './wizard-mapping.tsx';
import { ConfigStep } from './wizard-steps.tsx';

export type CreateDraft = ReturnType<typeof useCreateDraft>;

/** The step a person is on: one body per id. Review and the result belong to the frame. */
export function CreateStepBody({
  id,
  d,
  shown,
  serverFields,
  onCommit,
}: {
  id: CreateStepId;
  d: CreateDraft;
  /** This step's own errors are showing: its controls mark the fields. */
  shown: boolean;
  serverFields: Record<string, string>;
  /** A tile chosen with Enter or a double press. */
  onCommit: () => void;
}) {
  const { info, orgId, draft, setDraft, test, onTested, life, setLife } = d;
  const upload = info?.capabilities.upload === true;
  if (id === 'connector') {
    const canManage = Boolean(d.membership?.capabilities.includes('org:manage'));
    return (
      <>
        <ConnectorStep
          tiles={d.tiles}
          loading={d.connectors.isPending}
          type={d.type}
          recipe={d.recipeNow}
          onPick={d.pickTile}
          onCommit={onCommit}
          orgs={orgId ? null : (d.orgs.data?.items ?? [])}
          orgId={orgId}
          onOrg={d.setOrgId}
          showErrors={shown}
        />
        {d.lockedTile && orgId ? (
          <LockedTileView tile={d.lockedTile} orgId={orgId} canManage={canManage} />
        ) : null}
        {d.connectors.isError ? (
          <QueryFailed
            subject="connectors"
            compact
            error={d.connectors.error}
            onRetry={() => d.connectors.refetch()}
          />
        ) : null}
      </>
    );
  }
  if (id === 'config') {
    if (!info || !orgId) {
      return d.connector.isError ? (
        <QueryFailed
          subject="connector"
          compact
          error={d.connector.error}
          onRetry={() => d.connector.refetch()}
        />
      ) : (
        <SkeletonKeyValue label="Loading connector" />
      );
    }
    if (upload) {
      return (
        <UploadConfig
          upload={d.upload}
          draft={draft}
          onChange={setDraft}
          showErrors={shown}
          idError={d.config.cfgErrors.idColumn ?? serverFields['config.idColumn']}
        />
      );
    }
    const form = (
      <ConfigStep
        key={orgId}
        connector={info}
        orgId={orgId}
        draft={draft}
        onChange={setDraft}
        showErrors={shown}
        serverErrors={{
          config: prefixed(serverFields, 'config.'),
          secrets: prefixed(serverFields, 'secrets.'),
        }}
        test={test}
        onTest={onTested}
        onSample={d.setRestSample}
      />
    );
    return info.capabilities.auth === 'oauth2' ? (
      <div className="flex flex-col gap-4">
        <OAuthStates state="ready" name={info.displayName} scopes={info.oauthScopes} />
        {form}
      </div>
    ) : (
      form
    );
  }
  if (id === 'objects') {
    return (
      <ObjectsStep
        info={info}
        recipe={d.recipeNow}
        onChoose={(key) => d.tiles.filter((t) => t.key === key).forEach((t) => void d.pickTile(t))}
        items={d.picks.items}
        selected={d.picks.objects ?? []}
        onSelected={d.picks.onObjects}
      />
    );
  }
  if (id === 'mapping') {
    return (
      <WizardMapping
        info={info}
        orgId={orgId}
        templateOrg={d.templateOrg}
        life={life}
        setLife={setLife}
        draft={draft}
        test={test}
        onTest={onTested}
        rows={d.rows}
        setRows={d.setRows}
        errors={shown ? d.mapped.errors : {}}
        targets={d.targets}
        sources={d.sample}
        dataset={info?.type === 'demo' ? draft.config.dataset : undefined}
      />
    );
  }
  if (id === 'rules') {
    return (
      <SyncRulesStep
        info={info}
        outbound={d.outbound}
        onOutbound={d.setOutbound}
        deleteOnVoid={d.deleteOnVoid}
        onDeleteOnVoid={d.setDeleteOnVoid}
      />
    );
  }
  if (id === 'lifecycle') {
    return (
      <LifecycleFields
        value={life}
        onChange={setLife}
        keepOnly={d.keepOnly}
        capabilities={info?.capabilities}
        defaultMinutes={d.defaultMinutes}
        error={shown ? d.lifeError : undefined}
      />
    );
  }
  return null;
}
