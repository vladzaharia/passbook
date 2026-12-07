import { type ComponentProps, lazy, Suspense, useState } from 'react';
import { CUSTOMER_PREVIEW_STATES } from '@/shared/contracts/scan-settings-preview.ts';
import { customerSampleView } from '@/shared/screen-sample-customer.ts';
import type { PresetId, Route, VStyle } from '@/web/scan/marquee/content.ts';
import type { MarqueePreview as MarqueePreviewType } from '@/web/scan/marquee/preview.tsx';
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

const locked = (view: SettingsView, key: string) =>
  view.groups.find((g) => g.key === key)?.gate?.included === false;

/** The words the device would say: the inherited ones under this level's, none while the plan locks them. */
export function wordsOf(view: SettingsView): Partial<Record<(typeof SLOTS)[number], string>> {
  const out: Partial<Record<(typeof SLOTS)[number], string>> = {};
  const group = view.groups.find((g) => g.key === 'words');
  if (!group || locked(view, 'words')) return out;
  for (const layer of [asRecord(group.parentValue), asRecord(group.value)]) {
    for (const slot of SLOTS) {
      const raw = layer[slot];
      const word = typeof raw === 'string' ? raw : asRecord(raw).word;
      if (typeof word === 'string' && word) out[slot] = word;
    }
  }
  return out;
}

const ROUTE_OF: Record<string, Route> = {
  left: 'l',
  right: 'r',
  ahead: 'a',
  l: 'l',
  r: 'r',
  a: 'a',
};

/** What the Marquee draws beyond the sample view: words, and routes only while the plan includes them. */
export function lookExtras(
  view: SettingsView,
): NonNullable<ComponentProps<typeof MarqueePreviewType>['look']> {
  const verdict = asRecord(view.groups.find((g) => g.key === 'verdict')?.value);
  const extras: NonNullable<ComponentProps<typeof MarqueePreviewType>['look']> = {
    words: wordsOf(view),
  };
  if (locked(view, 'routes')) return extras;
  const routes = asRecord(view.groups.find((g) => g.key === 'routes')?.value);
  const route = ROUTE_OF[String(asRecord(routes.route).arrow ?? routes.route)];
  if (route) extras.route = route;
  const desk = ROUTE_OF[String(routes.deskRoute)];
  if (desk === 'l' || desk === 'r') extras.deskRoute = desk;
  if (verdict.routeStyle === 'rail' || verdict.routeStyle === 'arrow')
    extras.routeStyle = verdict.routeStyle;
  return extras;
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
  const extras = lookExtras(view);
  const style = asRecord(view.groups.find((g) => g.key === 'verdict')?.value).style;
  const sample = customerSampleView(tab as State, { words: extras.words ?? {} });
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
              look={extras}
              step={step}
              {...(brandName ? { brandName } : {})}
            />
          </Suspense>
        )}
      </PreviewFrame>
    </div>
  );
}
