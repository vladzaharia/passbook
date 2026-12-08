import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { pageOf } from '@/shared/contracts/common.ts';
import {
  type CreateTagJob,
  TAG_DEVICES_PATH,
  TAG_JOBS_PATH,
  type TagDevice,
  TagDeviceSchema,
  TagJobSchema,
} from '@/shared/contracts/nfc-tag-jobs.ts';
import { RetiredTagsSchema, TagListSchema } from '@/shared/contracts/nfc-tags.ts';
import { KEY_TRANSPORTS } from '@/shared/contracts/reader-bridge.ts';
import { TAG_KEY_COPY } from '@/shared/copy/tag-job-errors.ts';
import { KEY_UI_COPY } from '@/shared/copy/tag-keying-ui.ts';
import { api } from '@/web/lib/api.ts';
import { ApiError, UserMessageError } from '@/web/lib/errors.ts';
import { useMode } from '@/web/lib/mode.ts';
import { useKeysets } from '../scanning/tags/keysets/api.ts';
import { tagKeys } from './api.ts';

const API = '/api/v1';
/** Chunks of one retire call are the server's; the loop only repeats until `remaining` is 0. */
const MAX_ROUNDS = 200;
/** A count read: one page, so a larger set shows "100+". */
export const KEYED_COUNT_PAGE = 100;

/** A device that can key: it reports `keying` on a key transport. */
export const canKey = (d: Pick<TagDevice, 'sources'>): boolean =>
  d.sources.some((s) => s.keying === true && KEY_TRANSPORTS.some((t) => t === s.transport));

/** Devices to offer a key job, the ones that cannot key left out. */
export function useKeyDevices(orgId: string, enabled = true) {
  const mode = useMode();
  return useQuery({
    queryKey: ['tag-key-devices', orgId, mode],
    enabled,
    queryFn: ({ signal }) =>
      api.get(API + TAG_DEVICES_PATH, pageOf(TagDeviceSchema), {
        query: { orgId, kind: 'key' },
        signal,
      }),
    select: (page) => page.items.filter(canKey),
  });
}

/** Keysets a key job may name: `page_keying` and live. */
export function useKeyKeysets(orgId: string, enabled = true) {
  const query = useKeysets(orgId);
  const items = (query.data?.items ?? []).filter(
    (k) => k.pageKeying === true && k.perTag && k.disabledAt === null,
  );
  return { ...query, enabled, keysets: items };
}

/** Every device, for the "Keyed on" filter. */
export function useAllDevices(orgId: string) {
  const mode = useMode();
  return useQuery({
    queryKey: ['tag-all-devices', orgId, mode],
    queryFn: ({ signal }) =>
      api.get(API + TAG_DEVICES_PATH, pageOf(TagDeviceSchema), { query: { orgId }, signal }),
    select: (page) => page.items,
  });
}

/** A key job's refusal in the copy deck's words; any other error keeps the server's sentence. */
export function keyErrorText(cause: unknown): unknown {
  if (cause instanceof ApiError) {
    const text = (TAG_KEY_COPY as Record<string, string | undefined>)[cause.code];
    if (text) return new UserMessageError(text);
  }
  return cause;
}

export function useCreateKeyJob(orgId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateTagJob) => {
      try {
        return await api.post(API + TAG_JOBS_PATH, TagJobSchema, body, { query: { orgId } });
      } catch (cause) {
        throw keyErrorText(cause);
      }
    },
    onSuccess: () => client.invalidateQueries({ queryKey: tagKeys.all }),
  });
}

/** How many tags a device keyed: one page, read for the confirms. */
export function useKeyedCount(orgId: string, deviceId: string | undefined) {
  const mode = useMode();
  return useQuery({
    queryKey: ['tag-keyed-count', orgId, mode, deviceId ?? ''],
    enabled: Boolean(deviceId),
    queryFn: ({ signal }) =>
      api.get(`${API}/nfc/tags`, TagListSchema, {
        query: { orgId, keyedBy: deviceId, limit: KEYED_COUNT_PAGE },
        signal,
      }),
    select: (page) => ({ n: page.items.length, more: page.nextCursor !== null }),
  });
}

/** A retire loop that stopped: how many tags it had already retired, and why. */
export class RetireStoppedError extends UserMessageError {
  readonly done: number;
  readonly reason: unknown;
  constructor(done: number, reason: unknown) {
    super(reason instanceof Error ? reason.message : KEY_UI_COPY.retireStopped);
    this.done = done;
    this.reason = reason;
  }
}

/** Retires every tag a device keyed: repeats the call until `remaining` is 0, reporting progress. */
export function useRetireKeyed(orgId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      keyedBy,
      onProgress,
    }: {
      keyedBy: string;
      onProgress?: (done: number, remaining: number) => void;
    }) => {
      let done = 0;
      try {
        for (let round = 0; round < MAX_ROUNDS; round += 1) {
          const r = await api.post(
            `${API}/nfc/tags/retire`,
            RetiredTagsSchema,
            { keyedBy },
            { query: { orgId } },
          );
          done += r.retired;
          onProgress?.(done, r.remaining);
          if (r.remaining === 0) return done;
          if (r.retired === 0) break;
        }
      } catch (cause) {
        throw new RetireStoppedError(done, cause);
      }
      throw new RetireStoppedError(done, new UserMessageError(KEY_UI_COPY.retireStopped));
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['tag-keyed-count'] }),
    onSuccess: () => client.invalidateQueries({ queryKey: tagKeys.all }),
  });
}
