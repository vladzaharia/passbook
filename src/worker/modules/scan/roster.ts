import type { z } from 'zod';
import { effectiveChannels } from '../../../shared/channels.ts';
import type { AcceptedCodeKind } from '../../../shared/contracts/accepted-codes.ts';
import type { ScanRosterSchema } from '../../../shared/contracts/scan-session.ts';
import { ROSTER_MAX_ENTRIES, ROSTER_TTL_MS } from '../../../shared/scan-offline.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { derivedHmacKey } from '../../platform/crypto.ts';
import { ValidationError } from '../../platform/errors.ts';
import { toBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { loadMany } from '../channels/service.ts';
import { rosterHashOfColumn } from '../passes/scan-code-at-rest.ts';
import { livePrintKeyVersions } from '../prints/codes.ts';
import { resetEpoch } from '../quad-codes/repo-reset.ts';
import { type ScanActor, scopeSessionId } from './actor.ts';
import { type AdmitsPass, matchesEvent } from './admits.ts';
import { localDay } from './counts.ts';
import { credentialDownload } from './credential-roster.ts';
import { requireOfflineList } from './offline-policy.ts';
import {
  acceptedCodesChangedSince,
  type RosterRow,
  rosterPage,
  rotatedCodesSince,
  voidedPrintsSince,
} from './repo-roster.ts';
import { rosterQuads } from './roster-quad.ts';
import { rosterRefuseOf } from './roster-refuse.ts';
import { rollingRosterHashes } from './roster-rolling.ts';
import { configEpochOf, credentialEpochOfActor } from './scan-epochs.ts';

type Roster = z.infer<typeof ScanRosterSchema>;
type Entry = Roster['entries'][number];

const PAGE = 2000;

/**
 * The session and its configuration revision (the scanner's `config_epoch`, which a staff sign-in, sign-out or idle unbind never moves). A switch of session, or a change to its settings or
 * passes, makes every earlier roster stamp stop verifying, so a stale list cannot label a read `listed`.
 */
export const scopeKeyOf = (actor: ScanActor): string =>
  `${scopeSessionId(actor) ?? ''}:${actor.scanningSession?.updatedAt ?? 0}:${configEpochOf(actor)}:${credentialEpochOfActor(actor)}`;

/**
 * The window MAC. It binds the device's scope to `asOf` and `validUntil`, so `batch` can tell a
 * roster this server issued to this session from a made-up one.
 */
export async function rosterSig(
  ctx: ServiceContext,
  actor: ScanActor,
  asOf: number,
  validUntil: number,
): Promise<string> {
  const key = await derivedHmacKey(ctx.env, 'scan-roster.v1');
  const frame = new TextEncoder().encode(
    JSON.stringify([actor.actorKey, scopeKeyOf(actor), actor.orgId, actor.mode, asOf, validUntil]),
  );
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, frame)));
}

/**
 * What one pass puts on the list: up to two hashes (scan code, printed code), one status and one
 * state. Never a name, a title, an input or a template. The barcode message's own hash is left off:
 * the roster cannot tell a random token from a member number, and an unkeyed hash of a number is
 * brute-forced offline from a stolen door. Only the scan code (128 random bits) and the printed
 * code are checked offline; a barcode that is the scan code is covered by the first.
 */
async function entriesOf(
  row: RosterRow,
  opts: {
    inside: boolean;
    day: boolean;
    paper: boolean;
    delta: boolean;
    group: () => string;
    /** A rolling pass's roster hash: it lists instead of the scan code, and offline reads it as static. */
    rolling: string | null;
    /** The device's keyed tag of the pass's QuadCode: static passes only, on the scan-code entry. */
    quad: string | null;
    /** The kinds this pass refuses on this device; absent when none. */
    refuse?: AcceptedCodeKind[];
  },
  ended: readonly string[],
): Promise<{ live: Entry[]; gone: Entry[] }> {
  const status: Entry['status'] =
    row.removed_at !== null || row.deleted_at !== null
      ? 'removed'
      : row.status === 'voided'
        ? 'voided'
        : 'active';
  const hashes = new Set<string>();
  // A rolling pass lists its live handle, not its static code: the door refuses that code, so offline does too (BL12b).
  const scanHash = row.scan_code && !opts.rolling ? await rosterHashOfColumn(row.scan_code) : null;
  if (scanHash) hashes.add(scanHash);
  if (opts.rolling) hashes.add(opts.rolling);
  // Paper that is not effectively on is left off, so offline never admits what the online door refuses.
  if (row.print_hash && opts.paper) hashes.add(row.print_hash);
  // On a delta the device may still hold the static hash from before the pass turned rolling: tell it to drop it.
  const staticGone =
    opts.delta && opts.rolling && row.scan_code ? [await rosterHashOfColumn(row.scan_code)] : [];
  const state: Entry['state'] = opts.inside ? 'in' : null;
  const day = opts.day ? { day: true } : {};
  // An ordinal shared by one pass's entries in this response lets the device mark the phone and paper codes together.
  const g = hashes.size > 1 ? { g: opts.group() } : {};
  const refuse = opts.refuse ? { refuse: opts.refuse } : {};
  return {
    live: [...hashes].map((h) => ({
      h,
      status,
      state,
      ...day,
      ...g,
      ...refuse,
      ...(opts.quad && h === scanHash ? { q: opts.quad } : {}),
    })),
    // On a delta the device still holds a print that paper-off took off the list: tell it to drop it.
    gone: [
      ...ended,
      ...staticGone,
      ...(opts.delta && row.print_hash && !opts.paper ? [row.print_hash] : []),
      // A print under a retired key version never verifies online: a device that holds it drops it.
      ...(opts.delta && row.retired_print_hash ? [row.retired_print_hash] : []),
    ]
      .filter((h, i, all) => !hashes.has(h) && all.indexOf(h) === i)
      .map((h) => ({ h, status: 'voided', state: null, ...day })),
  };
}

const eventIds = (actor: ScanActor): string[] =>
  (actor.events ?? (actor.event ? [{ event: actor.event }] : [])).map((e) => e.event.id);

export function gateScopes(actor: ScanActor, now: number): string[] {
  return [
    `day:${localDay(now, actor.timeZone)}`,
    ...(actor.events ?? (actor.event ? [{ event: actor.event }] : [])).map(
      (e) => `event:${e.event.id}`,
    ),
  ];
}

/** A mixed door can narrow to a different venue day. Keep the ordinary code list unchanged. */
export function recordGateScopes(actor: ScanActor, now: number): string[] {
  const scopes = new Set(gateScopes(actor, now));
  for (const { event } of actor.events ?? (actor.event ? [{ event: actor.event }] : [])) {
    if (event.opensAt <= now && now < event.closesAt)
      scopes.add(`day:${localDay(now, event.timeZone)}`);
  }
  return [...scopes];
}

/**
 * `GET /roster`: one page of the session's offline list. A cursor continues a download; `since`
 * asks for what changed after an earlier `asOf`. The scope is the actor's own: its admitted templates,
 * narrowed by its events' pass filters. A delta also names passes that left that scope (`gone`), so the
 * device deletes what it holds; the hashes are of passes it may have held, never of a pass it was not sent.
 */
export async function rosterFor(
  ctx: ServiceContext,
  actor: ScanActor,
  cursor: string | null,
  since: number | null,
): Promise<Roster> {
  const daily = await requireOfflineList(ctx, actor);
  const now = ctx.clock.now();
  const [after = '', countText = '0'] = (cursor ?? '').split('.');
  let count = Number(countText);
  if (!Number.isSafeInteger(count) || count < 0) throw new ValidationError('Bad cursor.');
  const rows = await rosterPage(
    ctx.env.DB,
    {
      orgId: actor.orgId,
      mode: actor.mode,
      templateIds: actor.templateIds,
      gateScopes: gateScopes(actor, now),
      since,
      all:
        since !== null &&
        (await acceptedCodesChangedSince(ctx.env.DB, actor.orgId, eventIds(actor), since, now)),
      printKeyVersions: livePrintKeyVersions(ctx.env),
    },
    after,
    PAGE,
  );
  const entries: Entry[] = [];
  const ended = new Map<string, string[]>();
  if (since !== null) {
    const ids = rows.map((r) => r.id);
    const dropped = [
      ...(await voidedPrintsSince(ctx.env.DB, ids, since)),
      ...(await rotatedCodesSince(ctx.env.DB, ids, since)),
    ];
    for (const v of dropped) ended.set(v.pass_id, [...(ended.get(v.pass_id) ?? []), v.roster_hash]);
  }
  const inScope = rows.filter((row) =>
    matchesEvent(actor, {
      templateId: row.template_id,
      personalization: JSON.parse(row.personalization),
    } satisfies AdmitsPass),
  );
  const rolling = await rollingRosterHashes(
    ctx,
    actor.orgId,
    actor.mode,
    inScope.map((r) => r.id),
  );
  const printed = inScope.filter((row) => row.print_hash);
  const loaded = await loadMany(
    ctx,
    printed.map((r) => ({
      id: r.id,
      orgId: actor.orgId,
      mode: actor.mode,
      templateId: r.template_id,
      templateVersion: r.template_version,
    })),
  );
  // A kiosk gets no QuadCode tags and no key; it never types a quad against a list.
  const quads = isKioskRole(actor.scanner?.deviceRole)
    ? null
    : await rosterQuads(
        ctx,
        actor,
        // A QuadCode reset starts a new run, so every device of the org and mode gets a new key.
        `${scopeKeyOf(actor)}:${await resetEpoch(ctx.env.DB, actor.orgId, actor.mode)}`,
        inScope.filter((r) => !rolling.has(r.id)),
      );
  const refuseOf = await rosterRefuseOf(ctx, actor, now);
  let ordinal = 0;
  // A pass that left the event filter is taken off a door that still holds it. `gone` tells the device to
  // delete the hash, not store it: a pass it never held stays unlisted, not "voided". Old codes and prints
  // a pass ended in the same window go too.
  if (since !== null) {
    const inScopeRows = new Set(inScope);
    for (const row of rows) {
      if (inScopeRows.has(row)) continue;
      const hashes = [
        row.scan_code ? await rosterHashOfColumn(row.scan_code) : null,
        row.print_hash,
        ...(ended.get(row.id) ?? []),
      ];
      for (const h of new Set(hashes))
        if (h) entries.push({ h, status: 'voided', state: null, gone: true });
    }
  }
  for (const row of inScope) {
    const inputs = loaded.get(row.id)?.inputs;
    const paper = inputs ? effectiveChannels({ ...inputs, entitlement: {} }).paper.on : false;
    const { live, gone } = await entriesOf(
      row,
      {
        inside: row.inside === 1,
        day: daily.has(row.template_id),
        paper,
        delta: since !== null,
        group: () => String(++ordinal),
        rolling: rolling.get(row.id) ?? null,
        quad: quads?.tags.get(row.id) ?? null,
        refuse: refuseOf(row),
      },
      ended.get(row.id) ?? [],
    );
    entries.push(...live, ...gone);
    // A pass that ended a print only drops hashes: it does not count against the list's size.
    count += live.length;
  }
  if (count > ROSTER_MAX_ENTRIES)
    throw new ValidationError(
      'Too many passes for an offline list. Narrow the session.',
      [],
      'OFFLINE_TOO_BIG',
    );
  const validUntil = now + ROSTER_TTL_MS;
  const last = rows[rows.length - 1];
  const subjects =
    cursor === null && actor.mode === 'test' && actor.principal === 'scanner'
      ? await credentialDownload(
          ctx,
          actor,
          now,
          scopeKeyOf(actor),
          recordGateScopes(actor, now),
          daily,
        )
      : null;
  return {
    entries,
    ...(subjects ? { credentialDownload: subjects } : {}),
    cursor: rows.length === PAGE && last ? `${last.id}.${count}` : null,
    asOf: now,
    validUntil,
    sig: await rosterSig(ctx, actor, now, validUntil),
    ...(quads ? { quadKey: quads.key } : {}),
  };
}
