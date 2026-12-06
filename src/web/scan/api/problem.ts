export interface Problem {
  code: string;
  title?: string;
  detail?: string;
  requestId?: string;
  fields?: Record<string, string>;
  /** STEP_UP_REQUIRED: where Polaris ID signs the person in. */
  signInUrl?: string;
  /** A 401 SCANNER_REVOKED: `unpaired` when the device left kiosk mode through the staff menu. */
  reason?: string;
  /** APPROVAL_LEVEL: the level needed, the level held, and whether a step-up can reach it. */
  approval?: ApprovalLevelProblem;
}

export interface ApprovalLevelProblem {
  required: string;
  have: string;
  stepUp: boolean;
}

/** Reads a problem+json body leniently: a proxy or an older server may leave fields out. */
export function problemOf(data: unknown): Problem | null {
  if (typeof data !== 'object' || data === null) return null;
  const o = data as Record<string, unknown>;
  if (typeof o.code !== 'string') return null;
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
  const fields: Record<string, string> = {};
  if (Array.isArray(o.issues))
    for (const issue of o.issues as unknown[]) {
      const i = issue as { path?: unknown; message?: unknown } | null;
      if (typeof i?.path === 'string' && typeof i.message === 'string') fields[i.path] = i.message;
    }
  const approval: ApprovalLevelProblem | undefined =
    o.code === 'APPROVAL_LEVEL' && typeof o.required === 'string' && typeof o.have === 'string'
      ? { required: o.required, have: o.have, stepUp: o.stepUp === true }
      : undefined;
  return {
    code: o.code,
    title: str(o.title),
    detail: str(o.detail),
    requestId: str(o.requestId),
    fields,
    signInUrl: str(o.signInUrl),
    reason: str(o.reason),
    ...(approval ? { approval } : {}),
  };
}
