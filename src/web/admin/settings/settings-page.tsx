import { PageHeader } from '@/web/ui/index.ts';
import { PlatformChannelsCards } from '../channels/settings-channels.tsx';
import { PLATFORM_FIELDS } from './fields-platform.ts';
import type { SaveGuard } from './form-values.ts';
import { MagicLinkImpact } from './magic-link-impact.tsx';
import { SettingsForm } from './settings-form.tsx';

/** Turning magic links off locks out everyone without Polaris ID: confirm with the count. */
function guardMagicLink(values: Record<string, unknown>): SaveGuard | null {
  if (values['auth.magicLinkEnabled'] !== false) return null;
  return {
    key: 'auth.magicLinkEnabled',
    title: 'Turn off magic-link sign-in?',
    description: <MagicLinkImpact />,
    confirmLabel: 'Turn off',
  };
}

/** Card sections like org detail; a dirty form's SaveBar room is at the end of main (AppShell). */
export function SettingsPage() {
  return (
    <>
      <PageHeader
        title="Platform settings"
        breadcrumbs={[{ label: 'Platform' }, { label: 'Settings' }]}
      />
      <div className="flex flex-col gap-6">
        <SettingsForm scope="platform" fields={PLATFORM_FIELDS} guard={guardMagicLink} />
        <PlatformChannelsCards />
      </div>
    </>
  );
}
