/**
 * How a membership principal proves it is still acting. A synchronous request carries its session,
 * which must be live. Deferred work (queued mail, a scheduled broadcast) has no session by design
 * (Rule 4): it carries the org `access_revision` captured when it was queued.
 */
export type MembershipLiveness =
  | { via: 'session'; sessionIdHash: string; orgAccessRevision?: number }
  | {
      via: 'deferred';
      orgAccessRevision: number;
      /** The user's `access_revision` when the work was queued: a disable and re-enable cancels it. */
      userAccessRevision: number;
      /**
       * Deferred principals are for queue, cron and workflow code (a job context). A request context
       * names this flag to hold one, for work that outlives its session by design.
       */
      allowRequestContext?: true;
    };

/**
 * How a pass holder proves itself, evaluated in SQL against the pass row at commit. The org and mode are the
 * pass row's own. `session`: the live session of the current owner (self-remove). `verified_email`: an active
 * user who verified the pass's holder email, for a pass with no owner (attach). `device`: the credential
 * snapshot the serial resolved to (Apple personalize).
 */
export type HolderProof =
  | {
      via: 'session';
      userId: string;
      sessionIdHash: string;
      /** An unlink (no re-sign) holds while the org is not active. Without it the org must be active. */
      unlink?: true;
    }
  | { via: 'verified_email'; userId: string }
  | {
      via: 'device';
      identityId: string;
      serial: string;
      authToken: string;
      credentialGeneration: number;
    }
  /** The bearer link (`/p/{token}`): the stored token at its link and credential generation. */
  | { via: 'link'; downloadToken: string; linkGeneration: number; credentialGeneration: number };
