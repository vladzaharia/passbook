import { Globe, UsersRound } from 'lucide-react';
import { INCIDENT_AUDIENCE, INCIDENT_WIZARD as W } from '@/shared/copy/incidents.ts';
import { OptionTile } from '@/web/ui/index.ts';
import { OrgPicker } from '../org-picker.tsx';
import type { IncidentForm } from './use-incident-form.ts';

/** Everyone, or specific organizations. */
export function StepAudience({
  form,
  errors,
}: {
  form: IncidentForm;
  errors: Record<string, string | undefined>;
}) {
  const { draft, patch } = form;
  return (
    <>
      <fieldset className="flex min-w-0 flex-col">
        <legend className="sr-only">{W.steps.audience.title}</legend>
        <div className="grid gap-3 @md:grid-cols-2">
          <OptionTile
            name="incident-audience"
            value="all"
            label={INCIDENT_AUDIENCE.all}
            description={W.audienceTile.all}
            icon={Globe}
            checked={draft.audience === 'all'}
            onSelect={() => patch({ audience: 'all' })}
          />
          <OptionTile
            name="incident-audience"
            value="orgs"
            label={W.audienceTile.orgsLabel}
            description={W.audienceTile.orgs(draft.orgs.length)}
            icon={UsersRound}
            checked={draft.audience === 'orgs'}
            onSelect={() => patch({ audience: 'orgs' })}
          />
        </div>
      </fieldset>
      {draft.audience === 'orgs' ? (
        <OrgPicker value={draft.orgs} onChange={(orgs) => patch({ orgs })} error={errors.orgIds} />
      ) : null}
    </>
  );
}
