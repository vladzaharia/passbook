import { useEffect, useMemo, useRef } from 'react';
import { rollingOf } from '@/passkit/template/scan-rolling.ts';
import type { PassJson, TemplateManifest } from '@/passkit/types.ts';
import { allKeys, type DraftAsset } from '@/shared/designer-ops/doc.ts';
import { previewAssetMap } from '@/shared/designer-ops/images.ts';
import { normalize, type PassTarget, type PassView } from '@/shared/pass-view/index.ts';
import { trueTagMarked } from '@/shared/true-tag-mark.ts';
import { FacePair } from '../../../channel-previews/face-pair.tsx';
import { prefersReducedMotion } from '../../../lib/motion.ts';
import { PassCardStage } from '../../../pass-card/index.tsx';
import { Badge, LoadingRail, Skeleton } from '../../../ui/index.ts';
import { useKept } from '../../../ui/keep.tsx';
import { useLoadedUrls } from './assets.ts';

/**
 * A field that first shows up in the dry run drops onto the card (translate and scale, 320 ms
 * spring); with reduced motion it fades. The first pass in only seeds the known keys.
 */
function usePartDrop(passJson: Record<string, unknown> | null | undefined) {
  const host = useRef<HTMLDivElement>(null);
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!passJson) return;
    const keys = new Set(allKeys(passJson));
    const before = known.current;
    known.current = keys;
    if (!before || !host.current) return;
    for (const key of keys) {
      if (before.has(key)) continue;
      const el = host.current.querySelector<HTMLElement>(`[data-fk="${CSS.escape(key)}"]`);
      if (!el?.animate) continue;
      const frames = prefersReducedMotion()
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: 'translateY(-14px) scale(1.08)' },
            { opacity: 1, transform: 'none' },
          ];
      el.animate(frames, {
        duration: prefersReducedMotion() ? 160 : 320,
        easing: prefersReducedMotion() ? 'linear' : 'cubic-bezier(0.34, 1.4, 0.64, 1)',
      });
    }
  }, [passJson]);
  return host;
}

function DesignerFace({
  view,
  face,
  target,
}: {
  view: PassView;
  face: 'front' | 'back';
  target: PassTarget;
}) {
  return (
    <PassCardStage
      view={view}
      face={face}
      target={target}
      tilt
      glow
      className="mx-auto w-full max-w-xs"
    />
  );
}

/** The live card, front and back (FacePair), drawn from the dry run's pass and the draft's files. */
export function DesignerPreview({
  passJson,
  assets,
  assetBase,
  checking,
  stripUrl,
  assetOverrides,
  target = 'ios27',
  manifest,
}: {
  passJson: Record<string, unknown> | null | undefined;
  assets: readonly DraftAsset[];
  assetBase: string;
  checking: boolean;
  /** A stamp card's strip, drawn in the browser for the preview count. */
  stripUrl?: string | null;
  /** File name to URL: the organization's logo and icon, where they apply. */
  assetOverrides?: Record<string, string> | undefined;
  /** The face the Edit layout toggle has selected; iOS 27 when the pass has one layout. */
  target?: PassTarget;
  /** The template's manifest: a rolling one draws the LiveCode mark, a TrueTag-only door policy the TrueTag, where the build puts them. */
  manifest?: TemplateManifest | undefined;
}) {
  const host = usePartDrop(passJson);
  // Kept across the phone breakpoint, which replaces the card with another tree.
  const [face, setFace] = useKept<'front' | 'back'>('stage:face', 'front');
  const loaded = useLoadedUrls(
    useMemo(() => previewAssetMap(assets, assetBase), [assets, assetBase]),
  );
  const view = useMemo(() => {
    if (!passJson) return null;
    try {
      const files = { ...loaded, ...assetOverrides };
      if (stripUrl) {
        files['strip@2x.png'] = stripUrl;
        files['strip@3x.png'] = stripUrl;
      }
      const rolling = manifest ? rollingOf(manifest) : null;
      return normalize(passJson as unknown as PassJson, {
        assets: files,
        ...(rolling
          ? { liveCode: { placement: manifest?.liveCode, photo: Boolean(manifest?.art) } }
          : {}),
        ...(trueTagMarked(manifest?.scan) ? { trueTag: { photo: Boolean(manifest?.art) } } : {}),
      });
    } catch {
      // A pass the card cannot read shows the fallback line; the issues list says why.
      return null;
    }
  }, [passJson, loaded, stripUrl, assetOverrides, manifest]);
  return (
    <div className="flex flex-col items-center gap-3" data-testid="designer-preview">
      <div ref={host} className="relative w-full">
        <LoadingRail show={checking} />
        {view ? (
          <FacePair
            face={face}
            onFace={setFace}
            front={<DesignerFace view={view} face="front" target={target} />}
            back={<DesignerFace view={view} face="back" target={target} />}
          />
        ) : passJson ? (
          <p role="alert" className="text-sm text-danger">
            This pass cannot be previewed. See the issues.
          </p>
        ) : (
          <Skeleton className="mx-auto aspect-[320/420] w-full max-w-xs rounded-xl" />
        )}
      </div>
      {view?.layouts.ios27.approximate ? (
        <Badge tone="neutral" title="Wallet lays this style out from its semantics.">
          Approximate
        </Badge>
      ) : null}
    </div>
  );
}
