import { lazy, Suspense, useState } from 'react';
import { CUSTOMER_PREVIEW_STATES } from '@/shared/contracts/scan-settings-preview.ts';
import { customerSampleView } from '@/shared/screen-sample-customer.ts';
import type { PresetId, VStyle } from '@/web/scan/marquee/content.ts';
import { PreviewFrame, type SettingsView } from '@/web/ui/settings/index.ts';
import { Skeleton } from '@/web/ui/skeleton.tsx';
import { asRecord } from './draft.ts';

/** The real Marquee screen, fetched only when a sheet opens. */
export const LazyMarqueePreview = lazy(() =>
  import('@/web/scan/marquee/preview.tsx').then((m) => ({ default: m.MarqueePreview })),
);

const TAB_LABEL: Record<string, string> = {
  ready: 'Ready',
  in: 'In',
  out: 'Out',
  value: 'Value',
  hold: 'Hold',
  desk: 'Desk',
  review: 'Review',
};
export const PREVIEW_TABS = CUSTOMER_PREVIEW_STATES.map((value) => ({
  value,
  label: TAB_LABEL[value] ?? value,
}));

type State = (typeof CUSTOMER_PREVIEW_STATES)[number];
const SLOTS = ['in', 'out', 'hold', 'desk'] as const;

/** The words a draft sets, by slot, for the sample view. */
function wordsOf(view: SettingsView): Partial<Record<(typeof SLOTS)[number], string>> {
  const words = asRecord(view.groups.find((g) => g.key === 'words')?.value);
  const out: Partial<Record<(typeof SLOTS)[number], string>> = {};
  for (const slot of SLOTS) {
    const raw = words[slot];
    const word = typeof raw === 'string' ? raw : asRecord(raw).word;
    if (typeof word === 'string' && word) out[slot] = word;
  }
  return out;
}

export const lookOf = (view: SettingsView) => view.presets.find((p) => p.gallery === 'look');

/** "Auto · now Landscape 1920×1080", from what the screen last reported. */
export function autoReadout(view: SettingsView): string | undefined {
  const look = lookOf(view);
  if (look?.id !== 'auto' || !look.auto) return undefined;
  const { orientation, viewport } = look.auto;
  const name = orientation === 'landscape' ? 'Landscape' : 'Portrait';
  return `Auto · now ${name} ${viewport.width}×${viewport.height}`;
}

export function CustomerPreview({
  view,
  title,
  playKey,
  draft,
  brandName,
}: {
  view: SettingsView;
  title: string;
  playKey?: string | undefined;
  draft?: { showing: 'saved' | 'unsaved'; onChange: (v: 'saved' | 'unsaved') => void } | undefined;
  brandName?: string | undefined;
}) {
  const [tab, setTab] = useState<string>('in');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const look = lookOf(view);
  const words = wordsOf(view);
  const style = asRecord(view.groups.find((g) => g.key === 'verdict')?.value).style;
  const sample = customerSampleView(tab as State, { words });
  return (
    <div data-tour="customer-preview">
      <PreviewFrame
        title={title}
        tabs={PREVIEW_TABS}
        tab={tab}
        onTab={setTab}
        theme={theme}
        onTheme={setTheme}
        draft={draft}
        autoReadout={autoReadout(view)}
        playKey={playKey}
      >
        {(step) => (
          <Suspense fallback={<Skeleton className="aspect-video w-full" />}>
            <LazyMarqueePreview
              view={sample}
              preset={(look?.id ?? 'auto') as PresetId | 'auto'}
              resolved={look?.auto?.resolved as PresetId | undefined}
              vstyle={typeof style === 'string' ? (style as VStyle) : undefined}
              step={step}
              {...(brandName ? { brandName } : {})}
            />
          </Suspense>
        )}
      </PreviewFrame>
    </div>
  );
}
