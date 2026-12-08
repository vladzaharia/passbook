import type { Scene } from '../../passkit/print/scene.ts';
import { printArtSlot } from '../../passkit/template/paper-assets.ts';
import { QUAD_COPY } from '../../shared/copy/quad.ts';
import { spellQuadCode } from '../../shared/quad-code.ts';
import { SceneSvg } from '../../web/paper/scene-svg.tsx';
import type { SceneDrawing } from '../modules/prints/pdf-scene-code.ts';

/** Where the template's images are served, by file name. */
export interface SceneFiles {
  logo?: string | undefined;
  art?: string | undefined;
  print?: Readonly<Record<string, string>> | undefined;
  photo?: string | undefined;
}

/** Image refs of the scene (see `specInput`) to the URLs the page loads them from. */
export function sceneImages(
  files: SceneFiles,
  url: (name: string) => string | undefined,
  artUrl: (name: string) => string | undefined = url,
): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (ref: string, u: string | undefined) => {
    if (u) out[ref] = u;
  };
  if (files.logo) put('logo', url(files.logo));
  if (files.art) put('art', url(files.art));
  if (files.photo) out.photo = files.photo;
  // Print art is never a public image: its own route, under the page's capability.
  for (const [slot, name] of Object.entries(files.print ?? {}))
    put(`art:${slot}`, printArtSlot(name) ? artUrl(name) : url(name));
  return out;
}

/**
 * Every page of the scene as an SVG in millimetres, with the typed code read out in words: the
 * drawing is one image to a screen reader, and the code is the part a person has to hear.
 */
export function SceneSheet({
  scene,
  images,
  label,
  quad,
}: {
  scene: Scene<SceneDrawing>;
  images: Record<string, string>;
  label: string;
  quad?: string | undefined;
}) {
  return (
    <div className="pp-scene-sheet" data-scene>
      {scene.pages.map((p, i) => (
        <div className="pp-face" key={p.face}>
          <SceneSvg scene={scene} page={i} images={images} label={label} />
        </div>
      ))}
      {quad ? (
        <p className="pp-sr" data-reading>
          {QUAD_COPY.reading} {spellQuadCode(quad).join(' ')}
        </p>
      ) : null}
    </div>
  );
}
