import { CircleX, Info, Plus, TriangleAlert } from 'lucide-react';
import { INCIDENT_PRESETS } from '@/shared/copy/incident-presets.ts';
import { INCIDENT_WIZARD as W } from '@/shared/copy/incidents.ts';
import { NOTICE_IMPACT } from '@/shared/copy/notices.ts';
import { OptionTile } from '@/web/ui/index.ts';
import { componentLabel } from '../labels.ts';
import { BLANK, type IncidentForm } from './use-incident-form.ts';

const IMPACT_ICON = { notice: Info, degraded: TriangleAlert, outage: CircleX } as const;

/** The nine presets and a blank start, two columns from tablet up. */
export function StepStart({ form }: { form: IncidentForm }) {
  return (
    <fieldset className="flex min-w-0 flex-col">
      <legend className="sr-only">{W.steps.start.title}</legend>
      <div className="grid gap-3 @md:grid-cols-2">
        {INCIDENT_PRESETS.map((p) => (
          <OptionTile
            key={p.id}
            name="incident-start"
            value={p.id}
            label={p.label}
            description={W.summary.incident(NOTICE_IMPACT[p.impact], componentLabel(p.component))}
            icon={IMPACT_ICON[p.impact]}
            checked={form.draft.start === p.id}
            onSelect={form.pick}
          />
        ))}
        <OptionTile
          name="incident-start"
          value={BLANK}
          label={W.blank}
          description={W.blankLine}
          icon={Plus}
          className="border-dashed"
          checked={form.draft.start === BLANK}
          onSelect={form.pick}
        />
      </div>
    </fieldset>
  );
}
