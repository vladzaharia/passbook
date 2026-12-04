import {
  ArrowRightLeft,
  CalendarClock,
  LayoutTemplate,
  Mail,
  Pencil,
  Sparkles,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import type { ConnectorInfoSchema, RecipeInfo } from '@/shared/contracts/connections.ts';
import { connectorIcon } from '../../lib/connector-icons.ts';
import { ENTITY } from '../../lib/entities.ts';
import {
  Button,
  Callout,
  Card,
  CardBody,
  CardHeader,
  EntityArt,
  KeyValue,
} from '../../ui/index.ts';
import type { SourceField } from '../mapping/mapping.ts';
import { senderIcon } from './connector-tiles.ts';
import { STEP } from './create-wizard-steps.ts';
import { datasetOfSample } from './demo/datasets.ts';
import { RecordCard } from './demo/record-card.tsx';
import { MODE_LABEL } from './labels.ts';
import { type Lifecycle, scheduled } from './lifecycle-fields.tsx';

type Connector = z.infer<typeof ConnectorInfoSchema>;

const ON_MISSING = { keep: 'Keep the pass', flag: 'Flag the pass', void: 'Void the pass' };

function Line({ icon: Icon, children }: { icon: typeof Mail; children: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2 align-top">
      <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

export function ReviewStep({
  orgName,
  connector,
  name,
  life,
  templateName,
  mappings,
  defaultMinutes,
  upload,
  rules,
  onEdit,
}: {
  orgName: string;
  connector: Connector | undefined;
  name: string;
  life: Lifecycle;
  templateName: string | undefined;
  mappings: number;
  defaultMinutes: number | undefined;
  /** A file upload syncs when a file is applied. */
  upload?: boolean;
  /** The Sync rules card, between Mapping and Issuing. */
  rules?: ReactNode;
  onEdit: (step: number) => void;
}) {
  const Icon = connectorIcon(connector?.type ?? '');
  const edit = (step: number, what: string) => (
    <Button
      variant="ghost"
      size="sm"
      iconStart={<Pencil aria-hidden />}
      aria-label={`Edit ${what}`}
      onClick={() => onEdit(step)}
    >
      Edit
    </Button>
  );
  const minutes = life.intervalMinutes.trim() || (defaultMinutes ? String(defaultMinutes) : '');
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {connector?.capabilities.auth === 'oauth2' ? (
        <Callout tone="info" title={`Sign in to ${connector.displayName} after Create`} />
      ) : null}
      {mappings === 0 ? (
        <Callout tone="warning" title="No mappings">
          {life.autoCreate
            ? 'Passes cannot be created without mappings. Add them on Mapping.'
            : 'Records reach passes only through mappings.'}
        </Callout>
      ) : null}
      <Card>
        <CardHeader title="Connect" actions={edit(STEP.connect, 'connect')} />
        <CardBody>
          <KeyValue
            items={[
              { label: 'Name', value: name },
              { label: 'Organization', value: orgName },
              {
                label: 'Connector',
                value: <Line icon={Icon}>{connector?.displayName ?? '—'}</Line>,
              },
            ]}
          />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Mapping" actions={edit(STEP.mapping, 'mapping')} />
        <CardBody>
          <KeyValue
            items={[
              {
                label: 'Template',
                value: templateName ? <Line icon={LayoutTemplate}>{templateName}</Line> : null,
              },
              {
                label: 'Mappings',
                value: <Line icon={ArrowRightLeft}>{mappings === 0 ? 'None' : mappings}</Line>,
              },
            ]}
          />
        </CardBody>
      </Card>
      {rules}
      <Card>
        <CardHeader title="Issuing" actions={edit(STEP.issuing, 'issuing')} />
        <CardBody>
          <KeyValue
            items={[
              { label: 'Mode', value: upload ? 'On apply' : MODE_LABEL[life.mode] },
              ...(scheduled(life.mode)
                ? [
                    {
                      label: 'Interval',
                      value: minutes ? <Line icon={CalendarClock}>Every {minutes} min</Line> : null,
                    },
                  ]
                : []),
              { label: 'Holder email', value: life.holderEmailField || null, mono: true },
              {
                label: 'New records',
                value: <Line icon={Sparkles}>{life.autoCreate ? 'Create passes' : 'Off'}</Line>,
              },
              {
                label: 'Email new passes',
                value: <Line icon={Mail}>{life.autoEmail ? 'On' : 'Off'}</Line>,
              },
              { label: 'Missing records', value: ON_MISSING[life.onMissing] },
            ]}
          />
        </CardBody>
      </Card>
    </div>
  );
}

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
