import type { z } from 'zod';
import type { ConnectorInfoSchema, RecipeInfo } from '@/shared/contracts/connections.ts';
import { connectorIcon } from '../../lib/connector-icons.ts';
import { ENTITY } from '../../lib/entities.ts';
import { EntityArt, KeyValue } from '../../ui/index.ts';
import type { SourceField } from '../mapping/mapping.ts';
import { senderIcon } from './connector-tiles.ts';
import { STEP } from './create-wizard-steps.ts';
import { datasetOfSample } from './demo/datasets.ts';
import { RecordCard } from './demo/record-card.tsx';

type Connector = z.infer<typeof ConnectorInfoSchema>;

/**
 * The wizard stage: the connector, then the first record from Test (plugs, centred in the stage,
 * until there is one).
 */
export function WizardAside({
  connector,
  sender,
  sample,
  step,
}: {
  connector: Connector | undefined;
  /** The sender fixed by a tile; it names the aside in place of the webhook connector. */
  sender?: RecipeInfo | undefined;
  sample: readonly SourceField[];
  /** The wizard's step: the empty sample hint belongs to Configuration and Mapping only. */
  step: number;
}) {
  const Icon = sender ? senderIcon(sender.id) : connectorIcon(connector?.type ?? '');
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-5">
      {connector ? (
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface-raised text-fg-muted"
          >
            <Icon className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-fg-strong">
              {sender?.label ?? connector.displayName}
            </p>
            {sender || connector.description ? (
              <p className="mt-0.5 text-xs text-fg-muted">
                {sender ? sender.line : connector.description}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      {connector?.type === 'demo' &&
      sample.some((f) => f.preview !== undefined) &&
      datasetOfSample(sample) ? (
        <RecordCard
          dataset={datasetOfSample(sample) as NonNullable<ReturnType<typeof datasetOfSample>>}
          sample={sample.map((f) => ({ pointer: f.pointer, preview: f.preview ?? '' }))}
        />
      ) : sample.length ? (
        <div className="flex min-w-0 flex-col gap-3 border-t border-border pt-5">
          <p className="text-xs font-medium text-fg-muted">Sample record</p>
          <KeyValue
            items={sample.slice(0, 8).map((f) => ({ label: f.pointer, value: f.preview ?? '—' }))}
          />
        </div>
      ) : (
        <div data-art-host="" className="my-auto flex flex-col items-center gap-2 text-center">
          <EntityArt name={ENTITY.connection.art} size="sm" />
          <p className="text-xs text-fg-muted">
            {!connector
              ? null
              : connector.capabilities.upload
                ? 'The first row shows here.'
                : step === STEP.connect
                  ? 'Test shows a sample record here.'
                  : step === STEP.mapping
                    ? 'Test to load a sample.'
                    : null}
          </p>
        </div>
      )}
    </div>
  );
}
