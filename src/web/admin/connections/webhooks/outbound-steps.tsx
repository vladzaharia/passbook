import { FileText, Globe, Layers, Send } from 'lucide-react';
import { pluralize } from '../../../lib/format.ts';
import { LimitMeter, type WizardReviewSection } from '../../../ui/index.ts';
import { UrlField } from './endpoint-fields.tsx';
import type { FormState } from './form-state.ts';
import { endpointHost } from './health.ts';
import type { OutboundStepId } from './outbound-rail.ts';

/** The destination: your server's URL, checked on blur, under the sandbox's endpoint count. */
export function OutboundStepWhere({
  quota,
  form,
  onChange,
  errors,
  checking,
  onUrlBlur,
}: {
  quota: { used: number; limit: number | null } | null;
  form: FormState;
  onChange: (patch: Partial<FormState>) => void;
  errors: Record<string, string | undefined>;
  checking: boolean;
  onUrlBlur: () => void;
}) {
  return (
    <div className="flex max-w-xl min-w-0 flex-col gap-4">
      {quota && quota.limit !== null ? (
        <LimitMeter
          used={quota.used}
          limit={quota.limit}
          noun={{ one: 'endpoint', other: 'endpoints' }}
          error="Delete one to add another."
        />
      ) : null}
      <UrlField
        autoFocus
        value={form}
        onChange={onChange}
        errors={errors}
        checking={checking}
        onUrlBlur={onUrlBlur}
      />
    </div>
  );
}

/** What the endpoint will have, by step, each with a way back. */
export function outboundSections(form: FormState): WizardReviewSection<OutboundStepId>[] {
  const description = form.description.trim();
  return [
    {
      id: 'where',
      title: 'Endpoint',
      rows: [
        {
          icon: Globe,
          title: endpointHost({ url: form.url.trim(), urlMasked: form.url.trim() }),
          mono: true,
        },
        ...(description ? [{ icon: FileText, title: description }] : []),
      ],
    },
    {
      id: 'events',
      title: 'Events',
      rows: [
        { icon: Send, title: pluralize(form.eventTypes.length, 'event') },
        {
          icon: Layers,
          title:
            form.templateMode === 'all' ? 'All templates' : `${form.templateIds.length} selected`,
        },
      ],
    },
  ];
}
