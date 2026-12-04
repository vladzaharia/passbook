import type { Dispatch, SetStateAction } from 'react';
import type { z } from 'zod';
import type { ConnectorInfoSchema, RecipeId } from '@/shared/contracts/connections.ts';
import type { ConnectorObject } from '@/shared/contracts/connections-objects.ts';
import { errorMessage } from '../../lib/errors.ts';
import { SkeletonKeyValue } from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import type { MappingRow, SourceField } from '../mapping/mapping.ts';
import type { targetsOf } from '../mapping/mapping-editor.tsx';
import { prefixed } from './config-schema.ts';
import { STEP } from './create-wizard-steps.ts';
import { UploadConfig } from './files/upload-config.tsx';
import type { UploadDraft } from './files/use-upload-draft.ts';
import { type Lifecycle, LifecycleFields } from './lifecycle-fields.tsx';
import { type OAuthState, OAuthStates } from './oauth-states.tsx';
import { ObjectsStep } from './objects-step.tsx';
import type { SampleField } from './rest/mapping-seed.ts';
import { ReviewDone } from './review-done.tsx';
import { SyncRulesCard } from './review-sync.tsx';
import { SyncRulesStep } from './sync-rules-step.tsx';
import type { TestOutcome } from './test-result.tsx';
import { WizardMapping } from './wizard-mapping.tsx';
import { ReviewStep } from './wizard-review.tsx';
import { type ConfigDraft, ConfigStep } from './wizard-steps.tsx';

type Connector = z.infer<typeof ConnectorInfoSchema>;

/** The steps after the connector pick: configuration, mapping, lifecycle and review. */
export function WizardBody(p: {
  step: number;
  info: Connector | undefined;
  connector: { isError: boolean; error: unknown; refetch: () => Promise<unknown> };
  orgId: string | undefined;
  orgName: string;
  draft: ConfigDraft;
  setDraft: Dispatch<SetStateAction<ConfigDraft>>;
  showErrors: boolean;
  serverFields: Record<string, string>;
  test: TestOutcome | undefined;
  onTested: (outcome: TestOutcome) => void;
  life: Lifecycle;
  setLife: Dispatch<SetStateAction<Lifecycle>>;
  lifeError: string | undefined;
  templateOrg: string | undefined;
  selectedTemplateName: string | undefined;
  rows: MappingRow[];
  setRows: (rows: MappingRow[]) => void;
  mapped: { mapping: Record<string, unknown>; errors: Record<string, string> };
  sample: readonly SourceField[];
  targets: ReturnType<typeof targetsOf>;
  cfgErrors: Record<string, string>;
  defaultMinutes: number | undefined;
  blockCreate: boolean;
  createFailed: boolean;
  createError: unknown;
  setStep: (step: number) => void;
  isUpload: boolean;
  /** A webhook goes on to the sender's side after Create: its name. */
  after?: string | undefined;
  upload: UploadDraft;
  /** The REST sample's fields, for the Mapping step. */
  onSample: (fields: SampleField[]) => void;
  /** The sender chosen at Source, and a change of it from Objects. */
  recipe: RecipeId | undefined;
  onObject: (id: string) => void;
  /** Sync rules: send pass changes to the source. */
  outbound: boolean;
  onOutbound: (on: boolean) => void;
  deleteOnVoid: boolean;
  onDeleteOnVoid: (on: boolean) => void;
  objectItems: ConnectorObject[];
  objects: string[];
  onObjects: (keys: string[]) => void;
  /** After Create: the sign-in's state and the done view's actions. */
  afterCreate: {
    oauth: { state: OAuthState; detail?: string } | undefined;
    retry: () => void;
    open: () => void;
  };
  createdName: string | undefined;
  creating: boolean;
  onAnother: () => void;
}) {
  const { step, info, connector, orgId, orgName, draft, setDraft, showErrors, serverFields } = p;
  const { test, onTested, life, setLife, lifeError, templateOrg } = p;
  const { rows, setRows, mapped, sample, targets, defaultMinutes, cfgErrors } = p;
  const { blockCreate, createFailed, createError, setStep, isUpload, upload, onSample } = p;
  return (
    <>
      {step === STEP.connect ? (
        info && orgId && isUpload ? (
          <UploadConfig
            upload={upload}
            draft={draft}
            onChange={setDraft}
            showErrors={showErrors}
            idError={cfgErrors.idColumn ?? serverFields['config.idColumn']}
          />
        ) : info && orgId && info.capabilities.auth === 'oauth2' ? (
          <div className="flex flex-col gap-4">
            <OAuthStates state="ready" name={info.displayName} scopes={info.oauthScopes} />
            <ConfigStep
              key={orgId}
              connector={info}
              orgId={orgId}
              draft={draft}
              onChange={setDraft}
              showErrors={showErrors}
              serverErrors={{
                config: prefixed(serverFields, 'config.'),
                secrets: prefixed(serverFields, 'secrets.'),
              }}
              test={test}
              onTest={onTested}
              onSample={onSample}
            />
          </div>
        ) : info && orgId ? (
          <ConfigStep
            key={orgId}
            connector={info}
            orgId={orgId}
            draft={draft}
            onChange={setDraft}
            showErrors={showErrors}
            serverErrors={{
              config: prefixed(serverFields, 'config.'),
              secrets: prefixed(serverFields, 'secrets.'),
            }}
            test={test}
            onTest={onTested}
            onSample={onSample}
          />
        ) : connector.isError ? (
          <QueryFailed
            subject="connector"
            compact
            error={connector.error}
            onRetry={() => connector.refetch()}
          />
        ) : (
          <SkeletonKeyValue label="Loading connector" />
        )
      ) : null}
      {step === STEP.objects ? (
        <ObjectsStep
          info={info}
          recipe={p.recipe}
          onChoose={p.onObject}
          items={p.objectItems}
          selected={p.objects}
          onSelected={p.onObjects}
        />
      ) : null}
      {step === STEP.mapping ? (
        <WizardMapping
          info={info}
          orgId={orgId}
          templateOrg={templateOrg}
          life={life}
          setLife={setLife}
          draft={draft}
          test={test}
          onTest={onTested}
          rows={rows}
          setRows={setRows}
          errors={showErrors ? mapped.errors : {}}
          targets={targets}
          sources={sample}
          dataset={info?.type === 'demo' ? draft.config.dataset : undefined}
        />
      ) : null}
      {step === STEP.rules ? (
        <SyncRulesStep
          info={info}
          outbound={p.outbound}
          onOutbound={p.onOutbound}
          deleteOnVoid={p.deleteOnVoid}
          onDeleteOnVoid={p.onDeleteOnVoid}
        />
      ) : null}
      {step === STEP.issuing ? (
        <LifecycleFields
          value={life}
          onChange={setLife}
          capabilities={info?.capabilities}
          defaultMinutes={defaultMinutes}
          error={showErrors ? lifeError : undefined}
        />
      ) : null}
      {step === STEP.review && (p.creating || p.createdName !== undefined) ? (
        <ReviewDone
          name={info?.displayName ?? draft.name}
          pending={p.creating}
          oauth={p.afterCreate.oauth?.state}
          oauthDetail={p.afterCreate.oauth?.detail}
          onOpen={p.afterCreate.open}
          onAnother={p.onAnother}
          onRetry={p.afterCreate.retry}
        />
      ) : null}
      {step === STEP.review && !p.creating && p.createdName === undefined ? (
        <>
          <ReviewStep
            orgName={orgName}
            connector={info}
            name={draft.name}
            life={life}
            templateName={p.selectedTemplateName}
            mappings={Object.keys(mapped.mapping).length}
            defaultMinutes={defaultMinutes}
            upload={isUpload}
            rules={
              <SyncRulesCard
                info={info}
                mapping={mapped.mapping}
                outbound={p.outbound}
                onEdit={setStep}
              />
            }
            onEdit={setStep}
          />
          {p.after ? (
            <p className="text-sm text-fg-muted">
              Next: add the webhook in {p.after}. Nothing is issued until its first event.
            </p>
          ) : null}
          {blockCreate ? (
            <p className="text-sm text-danger">
              Creating passes needs a template and mappings. Turn it off or add them.
            </p>
          ) : null}
          {createFailed ? (
            <p className="text-sm text-danger">
              {Object.keys(serverFields).length > 0
                ? 'Fix the highlighted fields on Connect.'
                : errorMessage(createError)}
            </p>
          ) : null}
        </>
      ) : null}
    </>
  );
}
