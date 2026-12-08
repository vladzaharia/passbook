import {
  PracticeDiscardSchema,
  PracticeKeptSchema,
  PracticeKitSchema,
} from '../../../shared/contracts/rehearsal.ts';
import { api } from '../../lib/api.ts';

const BASE = '/api/v1/practice';
const at = (path: string, orgId: string) => `${BASE}${path}?orgId=${encodeURIComponent(orgId)}`;

const inFlight = new Map<string, Promise<Record<string, string>>>();

async function requestKit(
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
  const call = running ?? requestKit(orgId, lessonId, pieces).finally(() => inFlight.delete(key));
  inFlight.set(key, call);
  return call;
}

export const markMade = (orgId: string, lessonId: string, kind: string, id: string) =>
  api.action('POST', at('/items', orgId), { lessonId, kind, id });

export const keepMade = (orgId: string, lessonId: string) =>
  api.post(at('/keep', orgId), PracticeKeptSchema, { lessonId });

export const discardMade = (orgId: string, lessonId: string) =>
  api.post(at('/discard', orgId), PracticeDiscardSchema, { lessonId });
