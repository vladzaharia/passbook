import { bindPass } from '../../../passkit/template/bindings.ts';
import { applyDefaults } from '../../../passkit/template/manifest.ts';
import type { Personalization } from '../../../passkit/types.ts';
import type { AssistantRun } from '../../../shared/contracts/assistant.ts';
import { toBase64 } from '../../../shared/designer-ops/images.ts';
import { normalize, type PassView } from '../../../shared/pass-view/index.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { hideEmpty } from '../join/preview.ts';
import type { ReissuePrincipal } from '../passes/repo-bulk-principal.ts';
import { createTemplateRegistry } from '../templates/registry.ts';
import { orgZone } from './loop/context.ts';
import type { Raw } from './repo-read.ts';
import { runDto } from './service-run.ts';
import { runAuthorityOf } from './tools/authority.ts';
import { buildDraft } from './tools/draft-build.ts';
import type { StoredDraft } from './tools/repo-draft.ts';
import type { ToolScope } from './tools/types.ts';

const MAX_PREVIEW_FILES = 12;
const IMAGE = /^[A-Za-z0-9_@.-]{1,100}\.png$/;

const count = (view: PassView): number => {
  const l = view.layout;
  return (
    l.header.length +
    l.primary.length +
    l.secondary.length +
    l.auxiliary.flat().length +
    l.footer.length
  );
};

/** The draft as PassCard renders it, plus the result card's rows. Null when there is no valid draft yet. */
async function viewOf(
  ctx: ServiceContext,
  orgId: string,
  row: Raw,
  draft: StoredDraft,
): Promise<{ preview: PassView; fields: number; blueprint: string | null } | null> {
  const scope: ToolScope = {
    runId: row.id,
    orgId,
    authority: runAuthorityOf(JSON.parse(row.principal ?? 'null') as ReissuePrincipal),
    kind: row.kind,
    templateId: null,
  };
  const built = await buildDraft(ctx, scope, draft);
  const manifest = built.doc.manifest as never;
  const input = applyDefaults(manifest, (draft.testInput ?? {}) as Personalization);
  const { pass } = bindPass(
    { manifest, passJson: built.doc.passJson, assets: [] } as never,
    input,
    {},
  );
  delete pass.barcode;
  delete pass.barcodes;
  const assets: Record<string, string> = {};
  // A slot the run filled carries its bytes; the rest are the base's saved files, read as PassCard's asset route does.
  const registry = createTemplateRegistry(ctx.env, { ctx });
  const template = built.doc.assets.some((a) => !a.upload)
    ? await registry.resolve(built.sourceId, built.baseVersion)
    : null;
  for (const a of built.doc.assets.slice(0, MAX_PREVIEW_FILES)) {
    if (!IMAGE.test(a.name)) continue;
    if (a.upload) {
      assets[a.name] = `data:image/png;base64,${a.upload}`;
    } else if (template) {
      try {
        const bytes = new Uint8Array(
          await new Response(await registry.openAsset(template, a.name)).arrayBuffer(),
        );
        assets[a.name] = `data:image/png;base64,${toBase64(bytes)}`;
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
        ctx.log.info('ai.preview.file_missing', { orgId, runId: row.id, code: error.code });
      }
    }
  }
  const preview = hideEmpty(
    normalize(pass, {
      assets,
      timeZone: await orgZone(ctx, orgId),
      showZone: true,
      now: new Date(ctx.clock.now()),
    }),
  );
  return { preview, fields: count(preview), blueprint: built.blueprint ? built.sourceName : null };
}

/** `GET /assistant/runs/{id}`: the run, with the live preview and the summary rows when the draft allows. */
export async function runView(ctx: ServiceContext, orgId: string, row: Raw): Promise<AssistantRun> {
  const dto = runDto(row);
  if (!row.draft) return dto;
  const draft = JSON.parse(row.draft) as StoredDraft;
  // A pass run's draft is an input diff, with no template to render.
  if ('passId' in draft.base) return dto;
  let view: Awaited<ReturnType<typeof viewOf>> = null;
  try {
    view = await viewOf(ctx, orgId, row, draft);
  } catch (error) {
    ctx.log.info('ai.preview.skipped', {
      orgId,
      runId: row.id,
      code: error instanceof AppError ? error.code : 'AI_PREVIEW_FAILED',
    });
  }
  if (!view) return dto;
  const summary: AssistantRun['summary'] =
    row.status === 'done' && row.kind === 'create'
      ? [
          ...(view.blueprint ? [{ label: 'Blueprint', value: view.blueprint }] : []),
          { label: 'Fields', value: String(view.fields) },
          {
            label: 'Images',
            value: String(new Set(JSON.stringify(draft.ops).match(/image\d+\.png/g)).size),
          },
          { label: 'Credits', value: String(row.credits_charged) },
        ]
      : null;
  return { ...dto, preview: view.preview as unknown as Record<string, unknown>, summary };
}
