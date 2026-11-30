import type { Dispatch, SetStateAction } from 'react';
import type { z } from 'zod';
import type { ConnectorInfoSchema } from '@/shared/contracts/connections.ts';
import { SkeletonKeyValue } from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import type { MappingRow, SourceField } from '../mapping/mapping.ts';
import type { targetsOf } from '../mapping/mapping-editor.tsx';
import { prefixed } from './config-schema.ts';
import { UploadConfig } from './files/upload-config.tsx';
import type { UploadDraft } from './files/use-upload-draft.ts';
import { type Lifecycle, LifecycleFields } from './lifecycle-fields.tsx';
import type { SampleField } from './rest/mapping-seed.ts';
import type { TestOutcome } from './test-result.tsx';
import { WizardMapping } from './wizard-mapping.tsx';
import { type ConfigDraft, ConfigStep } from './wizard-steps.tsx';

type Connector = z.infer<typeof ConnectorInfoSchema>;

/** The steps after the connector pick: configuration, mapping and lifecycle (the frame draws Review). */
export function WizardBody(p: {
  step: number;
  info: Connector | undefined;
  connector: { isError: boolean; error: unknown; refetch: () => Promise<unknown> };
  orgId: string | undefined;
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
  rows: MappingRow[];
  setRows: (rows: MappingRow[]) => void;
  mapped: { mapping: Record<string, unknown>; errors: Record<string, string> };
  sample: readonly SourceField[];
  targets: ReturnType<typeof targetsOf>;
  cfgErrors: Record<string, string>;
  defaultMinutes: number | undefined;
  isUpload: boolean;
  upload: UploadDraft;
  /** The REST sample's fields, for the Mapping step. */
  onSample: (fields: SampleField[]) => void;
}) {
  const { step, info, connector, orgId, draft, setDraft, showErrors, serverFields } = p;
  const { test, onTested, life, setLife, lifeError, templateOrg } = p;
  const { rows, setRows, mapped, sample, targets, defaultMinutes, cfgErrors } = p;
  const { isUpload, upload, onSample } = p;
  return (
    <>
      {step === 1 ? (
        info && orgId && isUpload ? (
          <UploadConfig
            upload={upload}
            draft={draft}
            onChange={setDraft}
            showErrors={showErrors}
            idError={cfgErrors.idColumn ?? serverFields['config.idColumn']}
          />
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
      {step === 2 ? (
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
      {step === 3 ? (
        <LifecycleFields
          value={life}
          onChange={setLife}
          capabilities={info?.capabilities}
          defaultMinutes={defaultMinutes}
          error={showErrors ? lifeError : undefined}
        />
      ) : null}
    </>
  );
}
