import { z } from 'zod';
import { ProblemSchema } from '@/shared/contracts/common.ts';
import { FORBIDDEN_MESSAGE, STATE_COPY } from '@/shared/copy/states.ts';

const RefusedDevicesSchema = z.object({
  devices: z.array(z.object({ id: z.string(), code: z.string() })),
});

export interface ApiErrorInit {
  status: number;
  code: string;
  title?: string;
  detail?: string;
  requestId?: string;
  fields?: Record<string, string>;
  issues?: ApiError['issues'];
  signInUrl?: string;
  /** A 429's Retry-After, in seconds. */
  retryAfter?: number;
  /** OPERATION_RUNNING: the operation that already runs, to show instead of an error. */
  operationId?: string;
  /** FEATURE_NOT_INCLUDED: the entitlement key the organization lacks. */
  feature?: string;
  /** OVER_NEW_LIMIT: the new plan's cap and what the organization has to hold. */
  limit?: number;
  need?: number;
  /** A refused bulk device switch: which devices, and why. */
  devices?: readonly { id: string; code: string }[];
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly requestId: string | undefined;
  /** Field path to message, from problem `issues`. */
  readonly fields: Record<string, string>;
  /** The problem's `issues` as sent. */
  readonly issues: readonly { path: string; message: string; code?: string | undefined }[];
  /** STEP_UP_REQUIRED and IDP_SIGN_IN_REQUIRED: where Polaris ID signs the person in. */
  readonly signInUrl: string | undefined;
  /** A 429's Retry-After, in seconds; absent when the server sent none. */
  readonly retryAfter: number | undefined;
  /** OPERATION_RUNNING: the operation already running (only the one that started it is told). */
  readonly operationId: string | undefined;
  /** FEATURE_NOT_INCLUDED: the entitlement key the organization lacks. */
  readonly feature: string | undefined;
  readonly limit: number | undefined;
  readonly need: number | undefined;
  readonly devices: readonly { id: string; code: string }[];

  constructor(init: ApiErrorInit) {
    super(init.detail ?? init.title ?? init.code);
    this.name = 'ApiError';
    this.status = init.status;
    this.code = init.code;
    this.title = init.title ?? init.code;
    this.requestId = init.requestId;
    this.fields = init.fields ?? {};
    this.issues = init.issues ?? [];
    this.signInUrl = init.signInUrl;
    this.retryAfter = init.retryAfter;
    this.operationId = init.operationId;
    this.feature = init.feature;
    this.limit = init.limit;
    this.need = init.need;
    this.devices = init.devices ?? [];
  }

  get isForbidden(): boolean {
    return this.status === 403;
  }
  get isUnauthorized(): boolean {
    return this.status === 401;
  }
  get isNotFound(): boolean {
    return this.status === 404;
  }
  get isConflict(): boolean {
    return this.status === 409 || this.status === 412;
  }
  get isTransient(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

/** An error whose message is already written for people: `errorMessage` shows it as is. */
export class UserMessageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserMessageError';
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

function refusedDevices(body: unknown): { devices?: { id: string; code: string }[] } {
  const found = RefusedDevicesSchema.safeParse(body);
  return found.success ? { devices: found.data.devices } : {};
}

const REQUEST_ID = /^[\w.-]{1,64}$/;

/** A request id fit to show and put in a support mail: 64 characters of letters, digits, _ . -. */
export function cleanRequestId(id: string | null | undefined): string | undefined {
  return id && REQUEST_ID.test(id) ? id : undefined;
}

/**
 * Maps a non-2xx response body (problem+json or anything else) to an ApiError. `headerRequestId` is
 * the response's `x-request-id` or `cf-ray`, used when the body names none.
 */
export function problemToError(
  status: number,
  body: unknown,
  retryAfter?: number,
  headerRequestId?: string,
): ApiError {
  const parsed = ProblemSchema.safeParse(body);
  if (parsed.success) {
    const p = parsed.data;
    const fields: Record<string, string> = {};
    for (const issue of p.issues ?? []) {
      if (!(issue.path in fields)) fields[issue.path] = issue.message;
    }
    return new ApiError({
      status,
      code: p.code,
      title: p.title,
      detail: p.detail,
      requestId: cleanRequestId(p.requestId) ?? cleanRequestId(headerRequestId),
      fields,
      issues: p.issues ?? [],
      signInUrl: p.signInUrl,
      ...(p.operationId ? { operationId: p.operationId } : {}),
      ...(p.feature ? { feature: p.feature } : {}),
      ...(p.limit === undefined ? {} : { limit: p.limit }),
      ...(p.need === undefined ? {} : { need: p.need }),
      ...refusedDevices(body),
      ...(retryAfter !== undefined ? { retryAfter } : {}),
    });
  }
  const fallbackId = cleanRequestId(headerRequestId);
  return new ApiError({
    status,
    code: status >= 500 ? 'server_error' : 'request_failed',
    detail: status >= 500 ? STATE_COPY.error : 'Request failed.',
    ...(fallbackId ? { requestId: fallbackId } : {}),
    ...(retryAfter !== undefined ? { retryAfter } : {}),
  });
}

/**
 * One sentence for the UI. Never exposes raw server text for 5xx. A string is taken as a message
 * already written for people, so passing one through again never wraps it twice.
 */
export function errorMessage(error: unknown): string {
  if (typeof error === 'string' && error) return error;
  if (error instanceof UserMessageError) return error.message;
  if (isApiError(error)) {
    // The body did not match its schema (lib/api.ts parse): a reload fetches the current app.
    if (error.code === 'invalid_response') return STATE_COPY.badResponse;
    if (error.status === 0) return STATE_COPY.network;
    if (error.status === 403) return FORBIDDEN_MESSAGE;
    // The server wrote these 503s for people (the Polaris ID binding is down).
    if (error.status === 503 && error.code === 'IDP_UNAVAILABLE') return error.message;
    if (error.status >= 500) return STATE_COPY.error;
    return error.message;
  }
  return STATE_COPY.error;
}
