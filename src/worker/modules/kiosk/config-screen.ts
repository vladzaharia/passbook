import { z } from 'zod';
import { rollingOf } from '../../../passkit/template/scan-rolling.ts';
import type { PassJson } from '../../../passkit/types.ts';
import { acceptedCodesFor, layerOf } from '../../../shared/accepted-codes.ts';
import {
  ACCEPTED_PASS_CAP,
  type ScreenAcceptedPass,
  type ScreenInfo,
} from '../../../shared/contracts/scan-screen.ts';
import { PassStyleSchema } from '../../../shared/contracts/templates.ts';
import { kioskWaysOf } from '../../../shared/scan-screen-defaults.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgBrandOf } from '../orgs/brand.ts';
import { isNotFound, resolveTemplate } from '../passes/builder.ts';
import type { ScanActor } from '../scan/guard.ts';
import { scanningSessionForDevice } from '../scan/repo-scanning-sessions.ts';
import { styleOf } from '../scan/resolve.ts';
import { kioskSettingsOf } from './lookup-gate.ts';
import {
  activeOrgTemplates,
  activeTemplatesByIds,
  type ScreenTemplateRow,
} from './repo-config-screen.ts';
import { kioskStatusRow } from './repo-status.ts';
import { hexOf, kioskMediaOf, readerOfStored } from './screen-ways.ts';

const NEUTRAL = { bg: '#ffffff', fg: '#111111', label: '#555555' };
const PLAIN = z.string().trim().min(1).max(40);

/** A line cut to 40 characters on a word-free boundary, or null when nothing plain is left. */
function lineOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cut = [
    ...value
      .normalize()
      .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
      .trim(),
  ]
    .slice(0, 40)
    .join('')
    .trim();
  return PLAIN.safeParse(cut).success ? cut : null;
}

/** Template ids this door accepts, in the resolved scope's order; `all` when it takes any pass type. */
async function acceptedIds(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<{ sessionKey: string; ids: string[] | 'all' }> {
  const scanner = actor.scanner;
  const session = scanner
    ? await scanningSessionForDevice(ctx.env.DB, actor.orgId, scanner.id)
    : null;
  const sessionKey = session?.id ?? scanner?.id ?? actor.actorKey;
  const ids = [
    ...new Set([...actor.templateIds, ...(actor.events ?? []).flatMap((e) => e.templateIds)]),
  ];
  if (ids.length > 0) return { sessionKey, ids };
  return { sessionKey, ids: actor.settings.acceptAllTemplates === true ? 'all' : [] };
}

async function passOf(
  ctx: ServiceContext,
  actor: ScanActor,
  row: ScreenTemplateRow,
  sessionKey: string,
  accent: string | null,
): Promise<{ pass: ScreenAcceptedPass; live: boolean } | null> {
  let passJson: PassJson;
  let live: boolean;
  try {
    const template = await resolveTemplate(ctx, actor.orgId, row.id);
    passJson = template.passJson;
    live =
      rollingOf(template.manifest) !== undefined &&
      acceptedCodesFor({
        template: layerOf(template.manifest.scan?.acceptedCodes),
        scanner: layerOf(actor.settings.checkIn?.acceptedCodes),
      }).kinds.includes('live');
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  const json = passJson as Record<string, unknown>;
  const logoText = lineOf(json.logoText);
  const fallback = accent ? { ...NEUTRAL, bg: hexOf(accent, NEUTRAL.bg) } : NEUTRAL;
  const style = PassStyleSchema.safeParse(styleOf(passJson));
  const pass: ScreenAcceptedPass = {
    key: (await keyedDigest(ctx.env, 'kiosk.screen-pass.v1', `${sessionKey}|${row.id}`)).slice(
      0,
      16,
    ),
    name: lineOf(json.description) ?? logoText ?? lineOf(row.name) ?? 'Pass',
    style: style.success ? style.data : 'generic',
    colors: {
      bg: hexOf(json.backgroundColor, fallback.bg),
      fg: hexOf(json.foregroundColor, fallback.fg),
      label: hexOf(json.labelColor, fallback.label),
    },
    art: { logo: null, strip: null, background: null, icon: null, logoText },
  };
  return { pass, live };
}

/** A 16-hex digest of the parts that make up the screen, so the Lobby redraws only on a change. */
async function revOf(ctx: ServiceContext, body: Omit<ScreenInfo, 'rev'>): Promise<string> {
  return (await keyedDigest(ctx.env, 'kiosk.screen-rev.v1', JSON.stringify(body))).slice(0, 16);
}

/**
 * `KioskConfig.screen`: what Accepted here and How to scan draw. The forms lead, pass types follow; no
 * template id leaves the server (G13 contract 1.2, 2). A failure leaves the screen out, not the config.
 */
export async function kioskScreenInfo(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<ScreenInfo | undefined> {
  try {
    return await buildScreen(ctx, actor);
  } catch (error) {
    ctx.log.error('kiosk.screen_failed', {
      orgId: actor.orgId,
      code: 'KIOSK_SCREEN_FAILED',
      error,
    });
    return undefined;
  }
}

async function buildScreen(ctx: ServiceContext, actor: ScanActor): Promise<ScreenInfo> {
  const scanner = actor.scanner;
  const settings = kioskSettingsOf(actor);
  const status = scanner
    ? await kioskStatusRow(ctx.env.DB, actor.orgId, actor.mode, scanner.id)
    : null;
  const reader = status ? readerOfStored(status.nfc_reader) : null;
  const ways = kioskWaysOf(
    {
      camera: status?.camera === 'available' ? 'available' : undefined,
      nfcReader: reader ? { state: reader.state } : undefined,
    },
    settings?.nfcReader.use ?? false,
  );
  const { passes: resolved, more, liveCodeMark } = await acceptedPasses(ctx, actor);
  // The session's order holds; an `all` door lists by name, which the query already did.
  const nfcTags =
    (settings?.nfcReader.use ?? false) &&
    (await entitledIn(ctx, actor.orgId, 'nfc', actor.mode, 'basic'));
  const body = {
    media: kioskMediaOf({ hasPasses: resolved.length > 0, nfcTags }),
    passes: resolved,
    more,
    ways,
    marks: [],
    ...(liveCodeMark ? { liveCodeMark } : {}),
  };
  return { rev: await revOf(ctx, body), ...body };
}

/** The pass types a door accepts as the screen draws them: the first twelve, and how many more there are. */
export async function acceptedPasses(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<{ passes: ScreenAcceptedPass[]; more: number; liveCodeMark: boolean }> {
  const { sessionKey, ids } = await acceptedIds(ctx, actor);
  const rows = ids === 'all' ? await activeOrgTemplates(ctx.env.DB, actor.orgId) : [];
  const named = ids === 'all' ? [] : await activeTemplatesByIds(ctx.env.DB, actor.orgId, ids);
  const byId = new Map(named.map((r) => [r.id, r] as const));
  const ordered =
    ids === 'all'
      ? rows
      : ids.flatMap((id) => {
          const row = byId.get(id);
          return row ? [row] : [];
        });
  const accent = (await orgBrandOf(ctx, actor.orgId)).accent;
  // Skipped templates make room for the next ones, within two batches so a config load stays cheap.
  const resolved: ScreenAcceptedPass[] = [];
  let liveCodeMark = false;
  for (let at = 0; at < ACCEPTED_PASS_CAP * 2 && resolved.length < ACCEPTED_PASS_CAP; ) {
    const batch = ordered.slice(at, at + ACCEPTED_PASS_CAP - resolved.length);
    if (batch.length === 0) break;
    at += batch.length;
    const got = await Promise.all(batch.map((r) => passOf(ctx, actor, r, sessionKey, accent)));
    for (const g of got) {
      if (!g) continue;
      resolved.push(g.pass);
      liveCodeMark ||= g.live;
    }
  }
  return {
    passes: resolved,
    more: Math.min(100, Math.max(0, ordered.length - resolved.length)),
    liveCodeMark,
  };
}
