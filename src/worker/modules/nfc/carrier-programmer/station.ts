import { z } from 'zod';
import { sha256Hex } from '../../../platform/ids.ts';
import { activeJob } from './repo.ts';
import {
  closeExpiredPrograms,
  modelBlocked,
  recordStation,
  stationEvidence,
} from './repo-station.ts';
import { type Custody, exchange } from './service.ts';

const label = z.string().regex(/^[A-Za-z0-9._ -]{1,64}$/);
const observation = z.strictObject({
  source: z.literal('simulation'),
  model: label,
  firmware: label,
  driver: label,
  host: z.string().regex(/^[a-z0-9.-]{1,128}$/),
  settings: z.string().regex(/^[a-f0-9]{64}$/),
  outcome: z.enum(['passed', 'blocked']),
});
type Station = z.infer<typeof observation>;
const refused = () => new Error('Station qualification refused.');

/** A simulator may record a private report after the original writer and fresh read-back both succeed.
 * The station cannot turn the report into an assignment, even when every simulated check passes.
 */
export async function qualifyStation(
  ctx: Custody,
  identity: { job: string; station: string; operator: string; lease: string },
  input: Station,
) {
  const parsed = observation.safeParse(input);
  if (!parsed.success || parsed.data.host !== ctx.host) throw refused();
  const now = ctx.clock.now();
  const job = await activeJob(
    ctx.inventory,
    identity.job,
    identity.station,
    identity.operator,
    await sha256Hex(identity.lease),
    now,
  );
  if (!job || job.issuer_ref !== ctx.issuer) throw refused();
  const station = parsed.data;
  if (station.outcome === 'passed') {
    if (
      job.state !== 'commissioned' ||
      !job.receipt_digest ||
      (await modelBlocked(ctx.inventory, ctx.issuer, station.model))
    )
      throw refused();
    const release = await exchange(ctx, {
      ...identity,
      operation: 'recover',
      revision: job.revision,
      replies: [],
    });
    if (!('receipt' in release) || release.receipt !== job.receipt_digest) throw refused();
  }
  const proofDigest = await sha256Hex(
    JSON.stringify([
      job.id,
      job.issuer_ref,
      job.lot_ref,
      job.station_ref,
      job.operator_ref,
      job.receipt_digest,
      station.model,
      station.firmware,
      station.driver,
      station.host,
      station.settings,
      station.outcome,
    ]),
  );
  const evidence = {
    jobId: job.id,
    issuer: job.issuer_ref,
    lot: job.lot_ref,
    station: job.station_ref,
    operator: job.operator_ref,
    readerModel: station.model,
    firmware: station.firmware,
    driver: station.driver,
    host: station.host,
    settingsDigest: station.settings,
    receiptDigest: job.receipt_digest,
    proofDigest,
    result: station.outcome,
    recordedAt: now,
  };
  if (!(await recordStation(ctx.inventory, job, evidence))) {
    const existing = await stationEvidence(ctx.inventory, job.id);
    if (!existing || existing.proofDigest !== proofDigest) throw refused();
  }
  return { result: station.outcome, source: 'simulation' as const, proofDigest };
}

export async function stationExchange(ctx: Custody, station: Station, input: unknown) {
  const observed = observation.safeParse(station);
  if (
    !observed.success ||
    observed.data.host !== ctx.host ||
    observed.data.outcome !== 'passed' ||
    (await modelBlocked(ctx.inventory, ctx.issuer, observed.data.model))
  )
    throw refused();
  return exchange(ctx, input);
}

export function expireIssuerHolds(ctx: Custody) {
  return closeExpiredPrograms(ctx.inventory, ctx.issuer, ctx.clock.now());
}
