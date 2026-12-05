import { HTTPException } from 'hono/http-exception';
import type { ZodError } from 'zod';
import { AppError, type FieldIssue } from './errors-core.ts';
import { isInternalCode } from './internal-codes.ts';

export interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
  requestId?: string;
  issues?: FieldIssue[];
  feature?: string;
  limit?: number;
  used?: number;
  /** An OVER_NEW_LIMIT refusal: what the new plan has to hold, so `need - limit` is the shortfall. */
  need?: number;
  signInUrl?: string;
  operationId?: string;
  headVersion?: string;
  reason?: string;
  required?: string;
  have?: string;
  stepUp?: boolean;
  deviceId?: string;
  orgId?: string;
}

/** Where a `Problem.type` points: the catalog page of the code (docs/api/errors.json). */
const PROBLEM_TYPE_BASE = 'https://passbook.mobile/developers/errors/';

const TITLES: Record<number, string> = {
  400: 'Bad request',
  401: 'Unauthenticated',
  403: 'Forbidden',
  404: 'Not found',
  405: 'Method not allowed',
  409: 'Conflict',
  412: 'Precondition failed',
  413: 'Payload too large',
  415: 'Unsupported media type',
  422: 'Validation failed',
  429: 'Too many requests',
  500: 'Internal error',
  501: 'Not implemented',
  502: 'Bad gateway',
  503: 'Service unavailable',
};

/** Tags a ZodError raised by the router's request validation: only that one is a 422; any other is a server fault. */
export class RequestInvalid extends Error {
  readonly error: ZodError;
  constructor(error: ZodError) {
    super('Invalid request.');
    this.error = error;
  }
}

export function zodIssues(error: ZodError): FieldIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
    code: issue.code,
  }));
}

export function toProblem(
  error: unknown,
  requestId?: string,
): Problem & { headers?: Record<string, string> } {
  let status = 500;
  let code = 'INTERNAL';
  let detail = 'Something went wrong. Try again later.';
  let issues: FieldIssue[] | undefined;
  let headers: Record<string, string> | undefined;
  let feature: string | undefined;
  let limit: number | undefined;
  let used: number | undefined;
  let need: number | undefined;
  let signInUrl: string | undefined;
  let operationId: string | undefined;
  let headVersion: string | undefined;
  let reason: string | undefined;
  let required: string | undefined;
  let have: string | undefined;
  let stepUp: boolean | undefined;
  let deviceId: string | undefined;
  let orgId: string | undefined;

  if (error instanceof AppError && !isInternalCode(error.code)) {
    ({
      status,
      code,
      issues,
      headers,
      feature,
      limit,
      used,
      need,
      signInUrl,
      operationId,
      headVersion,
      removedReason: reason,
      required,
      have,
      stepUp,
      removedDeviceId: deviceId,
      removedOrgId: orgId,
    } = error);
    detail = error.message;
  } else if (error instanceof RequestInvalid) {
    status = 422;
    code = 'VALIDATION';
    detail = 'Invalid request.';
    issues = zodIssues(error.error);
  } else if (error instanceof HTTPException) {
    status = error.status;
    code = status === 404 ? 'NOT_FOUND' : status === 413 ? 'PAYLOAD_TOO_LARGE' : 'HTTP_ERROR';
    detail = status < 500 ? error.message || TITLES[status] || 'Request failed.' : detail;
  }
  return {
    type: `${PROBLEM_TYPE_BASE}${code}`,
    title: TITLES[status] ?? 'Error',
    status,
    code,
    detail,
    ...(requestId ? { requestId } : {}),
    ...(issues?.length ? { issues } : {}),
    ...(feature ? { feature } : {}),
    ...(limit === undefined ? {} : { limit }),
    ...(used === undefined ? {} : { used }),
    ...(need === undefined ? {} : { need }),
    ...(signInUrl ? { signInUrl } : {}),
    ...(operationId ? { operationId } : {}),
    ...(headVersion ? { headVersion } : {}),
    ...(reason && code === 'SCANNER_REVOKED' ? { reason } : {}),
    ...(code === 'APPROVAL_LEVEL' && required ? { required } : {}),
    ...(code === 'APPROVAL_LEVEL' && have ? { have } : {}),
    ...(code === 'APPROVAL_LEVEL' && stepUp !== undefined ? { stepUp } : {}),
    ...(deviceId && code === 'SCANNER_REVOKED' ? { deviceId } : {}),
    ...(orgId && code === 'SCANNER_REVOKED' ? { orgId } : {}),
    ...(headers ? { headers } : {}),
  };
}

export function problemResponse(error: unknown, requestId?: string): Response {
  const { headers, ...body } = toProblem(error, requestId);
  return new Response(JSON.stringify(body), {
    status: body.status,
    headers: {
      'content-type': 'application/problem+json',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}
