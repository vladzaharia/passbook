import {
  PracticeDiscardSchema,
  PracticeKeptSchema,
  PracticeKitSchema,
  type PracticeObservedKind,
  PracticeObservedSchema,
} from '../../../shared/contracts/rehearsal.ts';
import { api } from '../../lib/api.ts';
import { ApiError } from '../../lib/errors.ts';

const BASE = '/api/v1/practice';
const at = (path: string, orgId: string) => `${BASE}${path}?orgId=${encodeURIComponent(orgId)}`;

/** One kit call at a time: two chapters, or a remounted panel, naming one piece must not build it twice. */
let kitQueue: Promise<unknown> = Promise.resolve();
const inFlight = new Map<string, Promise<Record<string, string>>>();

async function postKit(
  orgId: string,
  lessonId: string,
  pieces: readonly string[],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (let i = 0; i < pieces.length; i += 12) {
    const res = await api.post(at('/kit', orgId), PracticeKitSchema, {
      lessonId,
      pieces: pieces.slice(i, i + 12),
    });
    for (const [key, v] of Object.entries(res.pieces)) out[key] = v.id;
  }
  return out;
}

/** The wait before the one retry; tests replace it. */
export const kitRetry = {
  delayMs: 250,
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
};

/**
 * The kit pieces a chapter needs, as `{ key: id }`. At most 12 per call, so a long list goes in parts.
 * The same ask made while one is running shares it: the dev build starts a lesson twice (StrictMode),
 * and two builds of one template race on its name.
 */
export function makeKit(
  orgId: string,
  lessonId: string,
  pieces: readonly string[],
): Promise<Record<string, string>> {
  const key = `${orgId}|${lessonId}|${pieces.join(',')}`;
  const running = inFlight.get(key);
  if (running !== undefined) return running;
  // A concurrent build may not have written its row yet; one retry then finds it.
  const once = () =>
    postKit(orgId, lessonId, pieces).catch((error: unknown) =>
      error instanceof ApiError && error.status === 409
        ? kitRetry.sleep(kitRetry.delayMs).then(() => postKit(orgId, lessonId, pieces))
        : Promise.reject(error),
    );
  const made = kitQueue.then(once).finally(() => inFlight.delete(key));
  // The caller sees this call's failure; the next call starts regardless.
  kitQueue = made.catch(() => undefined);
  inFlight.set(key, made);
  return made;
}

export const markMade = (orgId: string, lessonId: string, kind: string, id: string) =>
  api.action('POST', at('/items', orgId), { lessonId, kind, id });

export const keepMade = (orgId: string, lessonId: string) =>
  api.post(at('/keep', orgId), PracticeKeptSchema, { lessonId });

export const discardMade = (orgId: string, lessonId: string) =>
  api.post(at('/discard', orgId), PracticeDiscardSchema, { lessonId });

/** What the person did since the lesson started: the server reads it, so a kept kit never counts. */
export const observed = (
  orgId: string,
  lessonId: string,
  kind: PracticeObservedKind,
  signal?: AbortSignal,
) =>
  api.get(`${BASE}/observed`, PracticeObservedSchema, {
    query: { orgId, lessonId, kind },
    ...(signal ? { signal } : {}),
  });
