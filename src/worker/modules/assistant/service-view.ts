import { bindPass } from '../../../passkit/template/bindings.ts';
import { applyDefaults } from '../../../passkit/template/manifest.ts';
import type { Personalization } from '../../../passkit/types.ts';
import type { AssistantRun } from '../../../shared/contracts/assistant.ts';
import { normalize, type PassView } from '../../../shared/pass-view/index.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { hideEmpty } from '../join/preview.ts';
import type { ReissuePrincipal } from '../passes/repo-bulk-principal.ts';
import { orgZone } from './loop/context.ts';
import type { Raw } from './repo-read.ts';
import { runDto } from './service-run.ts';
import { runAuthorityOf } from './tools/authority.ts';
import { buildDraft } from './tools/draft-build.ts';
import type { StoredDraft } from './tools/repo-draft.ts';
import type { ToolScope } from './tools/types.ts';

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
  // Only files that travel with the draft can be shown here; a base file has no URL until it is saved.
  for (const a of built.doc.assets)
    if (a.upload && IMAGE.test(a.name)) assets[a.name] = `data:image/png;base64,${a.upload}`;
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
            value: String(
              (draft.assets ?? []).filter((a) => JSON.stringify(draft.ops).includes(`"${a.name}"`))
                .length,
            ),
          },
          { label: 'Credits', value: String(row.credits_charged) },
        ]
      : null;
  return { ...dto, preview: view.preview as unknown as Record<string, unknown>, summary };
}
