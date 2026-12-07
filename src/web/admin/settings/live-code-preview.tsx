import { BRAND as LIVECODE } from '@/generated/brand-marks/livecode.ts';
import { LIVE_CODE_SURFACES, type LiveCodeTheme, liveCodePaint } from '@/shared/live-code-brand.ts';
import { cn } from '@/web/lib/cn.ts';
import { MotionBrandLockup } from '@/web/ui/brand-mark-motion.tsx';
import { LiveCodeMark } from '@/web/ui/live-code-mark.tsx';
import type { Draft } from './fields.ts';
import { useSettings } from './queries.ts';
import './live-code-preview.css';

const TILES: readonly { id: string; theme: LiveCodeTheme; ground: string; photo?: true }[] = [
  { id: 'light', theme: 'light', ground: LIVE_CODE_SURFACES.light[1] ?? '' },
  { id: 'dark', theme: 'dark', ground: LIVE_CODE_SURFACES.dark[1] ?? '' },
  { id: 'photo', theme: 'dark', ground: LIVE_CODE_SURFACES.dark[2] ?? '', photo: true },
];

/** The LiveCode as the draft would paint it, on a light, a dark and a photo ground. */
export function LiveCodePreview({ scope, draft }: { scope: string; draft: Draft }) {
  const entry = useSettings(scope).data?.items.find((item) => item.key === 'branding.liveCode');
  const setting = draft['branding.liveCode'] === 'brand' ? 'brand' : 'foil';
  const accent = String(draft['branding.accent'] ?? '');
  return (
    <div className="grid gap-3">
      <MotionBrandLockup brand={LIVECODE} size={24} motion="signature" trigger="hover" />
      <fieldset aria-label="Preview" className="m-0 grid min-w-0 grid-cols-3 gap-3 border-0 p-0">
        {TILES.map((tile) => {
          const paint = liveCodePaint({
            setting,
            entitled: !entry?.blockedByPlan,
            accent,
            theme: tile.theme,
          });
          return (
            <div
              key={tile.id}
              data-tile={tile.id}
              data-mode={paint.mode}
              style={{ backgroundColor: tile.ground }}
              className={cn(
                'lc-preview flex h-24 items-center justify-center rounded-lg border border-border-strong',
                tile.photo && 'lc-preview-photo',
              )}
            >
              <LiveCodeMark
                decorative
                size={40}
                scheme={tile.theme}
                {...(paint.mode === 'brand'
                  ? { tone: 'brand' as const, paint: { stops: paint.ring, head: paint.head } }
                  : {})}
              />
            </div>
          );
        })}
      </fieldset>
    </div>
  );
}
