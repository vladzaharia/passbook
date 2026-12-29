import { WifiOff } from 'lucide-react';
import { settingsOfflineVerdict } from '@/shared/scan-offline.ts';
import { SectionHead, SegmentedControl } from '@/web/ui/index.ts';
import { settingsOf } from '../scanners/scanner-draft.ts';
import type { SessionDraft } from './draft.ts';

/** O8: one setting for what the door does with no connection. */
export function SessionOfflineFields({
  draft,
  set,
}: {
  draft: SessionDraft;
  set: (patch: Partial<SessionDraft>) => void;
}) {
  const verdict = settingsOfflineVerdict(
    settingsOf(draft),
    draft.accepts === 'event' ? 0 : (draft.zoneIds?.length ?? 0),
  );
  return (
    <section className="mt-6 grid gap-3 border-t border-border pt-6" data-testid="session-offline">
      <SectionHead icon={WifiOff} title="When offline" />
      <SegmentedControl
        label="When offline"
        value={draft.whenOffline}
        onValueChange={(whenOffline) => set({ whenOffline })}
        options={[
          { value: 'stop', label: 'Stop' },
          { value: 'decide', label: 'Staff decide' },
          {
            value: 'list',
            label: 'Offline list',
            title: 'Use the offline list',
            disabled: !verdict.ok,
          },
        ]}
        block
      />
      {verdict.ok ? null : (
        <p className="text-xs text-fg-muted" role="note">
          {verdict.message}
        </p>
      )}
    </section>
  );
}
