import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { paperManifestIssues } from '../../../passkit/template/paper-static.ts';
import type { TemplateManifest } from '../../../passkit/types.ts';
import type {
  PrintDesignFit,
  PrintDesignFitResponse,
} from '../../../shared/contracts/print-designs.ts';
import { previewScene } from './preview.ts';

/**
 * What a save would say about these blocks, without saving: the fit events of each drawn face on
 * the sample text, and the block checks the save runs. `orgSite` is the org's site (null: none).
 */
export function fitPreview(
  body: PrintDesignFit,
  orgSite: string | null,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): PrintDesignFitResponse {
  const scene = previewScene(body, designs);
  const regions = Object.fromEntries(
    Object.entries(body.blocks ?? {}).map(([region, blocks]) => [region, { blocks }]),
  );
  const manifest = {
    schema: 1,
    paper: {
      design: body.design,
      size: body.size,
      ...(body.faces ? { faces: body.faces } : {}),
      ...(Object.keys(regions).length > 0 ? { blocks: { regions } } : {}),
    },
  } as unknown as TemplateManifest;
  const issues = paperManifestIssues(manifest, { designs, orgSite }).filter((i) =>
    i.path?.startsWith('paper.blocks'),
  );
  return {
    faces: scene.pages.map(({ face }) => ({
      face,
      fit: (scene.fit ?? []).filter((e) => e.face === face),
    })),
    issues: issues.map(({ severity, code, message, path }) => ({
      severity,
      code,
      message,
      ...(path ? { path } : {}),
    })),
  };
}
