import { macKeyVersion } from '../../platform/crypto.ts';
import { UnavailableError } from '../../platform/errors.ts';
import { keyRingProblems, macKeyProblems } from '../../platform/mac-key-config.ts';
import { macRootAgrees, secretVersions } from '../../platform/mac-roots.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { RESEAL_ERRORS_DEGRADED, resealStatus } from '../keys/reseal-status.ts';
import { retireProblems } from '../keys/retire.ts';
import { CURSOR, type Cursor, DONE, type Done } from '../keys/rewrap.ts';
import { stampOf } from '../keys/rewrap-tables.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { countOnMaster } from '../passes/repo-rolling-reseed.ts';
import { livePrintKeyVersions } from '../prints/codes.ts';
import { activePrintsByKeyVersion, countRetiredActivePrints } from '../prints/repo-key-versions.ts';
import { readSystemValue } from '../settings/repo.ts';
import type { Draft } from './checks.ts';
import { keysetInitialized } from './repo.ts';

/**
 * The key ring as a whole: root 1 and the pinned roots are available, every `MAC_ROOT_V<n>` matches its
 * KEK, retained evidence still verifies, and how far the envelope rewrap is (and which KEKs may be deleted,
 * docs/operations.md, KEK rotation). Reports versions and counts, never key material.
 */
export async function checkKeys(ctx: ServiceContext): Promise<Draft> {
  const base = { id: 'keys', kind: 'build', label: 'Key rotation' } as const;
  try {
    const env = ctx.env as {
      MAC_KEY_VERSION?: string;
      MAC_KEY_VERSION_PREVIOUS?: string;
      PRINT_CODE_MIN_VERSION?: string;
    };
    const kek = secretVersions(env, 'KEK');
    const macRoot = secretVersions(env, 'MAC_ROOT');
    const settings = { pin: env.MAC_KEY_VERSION, previous: env.MAC_KEY_VERSION_PREVIOUS };
    const printFloor = env.PRINT_CODE_MIN_VERSION;
    const problems = keyRingProblems({ kek, macRoot, ...settings, printFloor });
    const verified = new Set<number>();
    for (const version of macRoot) {
      const agrees = await macRootAgrees(env, version);
      if (agrees) verified.add(version);
      else if (agrees === false) {
        ctx.log.error('status.mac_root', { code: 'MAC_ROOT_MISMATCH', version });
        problems.push(`MAC_ROOT_V${version} does not match KEK_V${version}.`);
      }
    }
    const keysetReady = kek.length > 0 && (await keysetInitialized(ctx.env.DB));
    if (keysetReady) {
      try {
        await requireCredentialRefKeyset(ctx.env.DB, ctx.env);
      } catch (error) {
        if (!(error instanceof UnavailableError)) throw error;
        problems.push('Retained evidence does not match this key ring.');
      }
    }
    const now = ctx.clock.now();
    const done = (await readSystemValue(ctx.env.DB, DONE)) as Partial<Done> | null;
    const cursor = (await readSystemValue(ctx.env.DB, CURSOR)) as Partial<Cursor> | null;
    const stamp = kek.length > 1 ? stampOf(kek) : null;
    const finished = stamp !== null && done?.stamp === stamp;
    const state = stamp === null ? 'idle' : finished ? 'done' : 'running';
    const current = Math.max(0, ...kek);
    const rolling = new Map<number, number>();
    for (const n of kek) if (n < current) rolling.set(n, await countOnMaster(ctx.env.DB, n));
    const retirable = kek.filter(
      (n) =>
        n < current &&
        retireProblems({
          rolling: rolling.get(n),
          n,
          kek,
          macRoot,
          ...settings,
          done: finished ? done : null,
          rootVerified: verified.has(n),
          now,
        }).length === 0,
    );
    const unreadable = finished ? Number(done?.unreadable ?? 0) : 0;
    const reseal = await resealStatus(ctx.env, ctx.env.DB, current);
    // Active prints under a version that no longer verifies, or that is about to be retired: step 2 of the print code
    // rotation is done when this reaches 0 (docs/runbooks/mac-key-rotation.md). Skipped while a setting is invalid.
    const floorOk = macKeyProblems({ ...settings, printFloor }, null).length === 0;
    const printsRetired = floorOk
      ? await countRetiredActivePrints(ctx.env.DB, livePrintKeyVersions(ctx.env))
      : null;
    const printsOnOld = floorOk
      ? [...(await activePrintsByKeyVersion(ctx.env.DB))]
          .filter(([v]) => v < macKeyVersion(ctx.env))
          .reduce((sum, [, n]) => sum + n, 0)
      : null;
    const data = {
      printsRetired,
      printsOnOldVersion: printsOnOld,
      current,
      kekVersions: kek.join(','),
      macRoots: macRoot.join(','),
      keysetReady,
      rewrapState: state,
      rewrapStamp: stamp,
      rewrapSweep: cursor?.stamp === stamp ? (cursor?.sweep ?? null) : null,
      rewrapMoved: cursor?.stamp === stamp ? (cursor?.moved ?? null) : null,
      rewrapUnreadable: finished ? unreadable : null,
      rewrapStartedAt: cursor?.stamp === stamp ? (cursor?.startedAt ?? null) : null,
      retirable: retirable.join(','),
      ...reseal,
    };
    if (problems.length > 0) {
      ctx.log.error('status.keys', { code: 'KEY_RING_INVALID' });
      return { ...base, state: 'failing', detail: problems.join(' '), data };
    }
    if (printsRetired !== null && printsRetired > 0)
      return {
        ...base,
        state: 'degraded',
        detail: `${printsRetired} active prints are under a retired key version. Reprint them.`,
        data,
      };
    if (unreadable > 0)
      return {
        ...base,
        state: 'degraded',
        detail: `${unreadable} rows could not be moved to the newest KEK.`,
        data,
      };
    if (reseal.resealState === 'invalid')
      return {
        ...base,
        state: 'degraded',
        detail: 'KEK_RESEAL is not a KEK version or version:tag. Nothing is resealed.',
        data,
      };
    if ((reseal.resealErrors ?? 0) >= RESEAL_ERRORS_DEGRADED)
      return {
        ...base,
        state: 'degraded',
        detail: `The reseal failed ${reseal.resealErrors} runs in a row. Check KEK_RESEAL_FAILED.`,
        data,
      };
    if ((reseal.resealFailed ?? 0) > 0)
      return {
        ...base,
        state: 'degraded',
        detail: `${reseal.resealFailed} rows could not be resealed.`,
        data,
      };
    return { ...base, state: 'verified', detail: null, data };
  } catch (error) {
    ctx.log.error('status.keys_unavailable', { code: 'KEYS_UNAVAILABLE', error });
    return { ...base, state: 'failing', detail: 'Key check failed.' };
  }
}
