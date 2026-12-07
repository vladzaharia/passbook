import {
  PracticeDiscardSchema,
  PracticeKeptSchema,
  PracticeKitSchema,
  type PracticeObservedKind,
  PracticeObservedSchema,
} from '../../../shared/contracts/rehearsal.ts';
import { api } from '../../lib/api.ts';

const BASE = '/api/v1/practice';
const at = (path: string, orgId: string) => `${BASE}${path}?orgId=${encodeURIComponent(orgId)}`;

/** The kit pieces a chapter needs, as `{ key: id }`. At most 12 per call, so a long list goes in parts. */
export async function makeKit(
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
