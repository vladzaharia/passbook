import type { RelayPort } from './ntag424/sim/program.ts';

type Post = (path: string, body: unknown) => Promise<Response>;

/** The refusal a route answered with, as `programTag` would see an `AppError`. */
export class HttpRefusal extends Error {
  readonly status: number;
  readonly code: string | undefined;
  constructor(status: number, code: string | undefined) {
    super(`${status} ${code ?? ''}`);
    this.status = status;
    this.code = code;
  }
}

/**
 * The simulator's `RelayPort` over HTTP: each step is one device or key route call, so the credential's
 * checks run on every one. `transport` and `extra` ride on the start body only.
 */
export function httpPort(
  post: Post,
  opts: {
    transport?: string;
    extra?: Record<string, unknown>;
    base?: string;
    /** A tag job's start: the job rides on the start body, which then carries no purpose. */
    jobId?: string;
  } = {},
): RelayPort {
  const base = opts.base ?? '/tag-programs';
  const call = async (path: string, body: unknown) => {
    const r = await post(path, body);
    if (!r.ok) throw new HttpRefusal(r.status, ((await r.json()) as { code?: string }).code);
    return r.json();
  };
  return {
    start: (req) => {
      const { purpose: _purpose, ...rest } = req as typeof req & { purpose?: string };
      return call(base, {
        ...(opts.jobId ? { ...rest, jobId: opts.jobId } : req),
        ...(opts.transport ? { transport: opts.transport } : {}),
        ...opts.extra,
      }) as ReturnType<RelayPort['start']>;
    },
    auth: (id, req) => call(`${base}/${id}/auth`, req),
    reauth: (id, req) => call(`${base}/${id}/reauth`, req),
    probe: (id, req) => call(`${base}/${id}/probe`, req),
    result: (id, req) =>
      call(`${base}/${id}/result`, {
        responses: req.responses,
        readback: { tech: 'isodep', source: 'native', ndef: { type: 'U', value: req.url } },
        ...(req.prove ? { prove: req.prove } : {}),
      }),
  };
}
