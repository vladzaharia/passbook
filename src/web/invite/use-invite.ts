import { useQuery } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import {
  type InvitationAccept,
  InvitationAcceptSchema,
  InvitationClaimSchema,
  InvitationConfirmSchema,
  type InvitationPreview,
  InvitationPreviewSchema,
  InvitationSetupSchema,
} from '@/shared/contracts/invitations.ts';
import { INVITE_PATH, INVITE_SECRET } from '@/shared/invitation-link.ts';
import { isStrongAmr } from '@/shared/sign-in.ts';
import { api } from '../lib/api.ts';
import { ApiError, errorMessage } from '../lib/errors.ts';
import { useSession } from '../lib/session.ts';
import { goTo } from '../portal/goto.ts';
import { CHALLENGE_FAILED, CHALLENGE_WAIT_MS, useChallenge } from '../portal/use-magic-request.ts';

const KEY = 'passbook.invite';
const BASE = '/api/v1/invitations';
/** Back to this page after sign-in, where discovery picks the way: the secret waits in this tab's session storage. */
export const SIGN_IN_HREF = `/login?next=${encodeURIComponent(INVITE_PATH)}`;
/**
 * An account just made (or claimed) in Polaris ID has no row here yet, so /login discovery cannot find it and would
 * fall back to email: those paths, and platform invitations, sign in at Polaris ID directly.
 */
export const POLARIS_HREF = `/auth/oidc/start?next=${encodeURIComponent(INVITE_PATH)}`;
const DEVELOPERS_HREF = `/auth/oidc/start?next=${encodeURIComponent('/developers')}`;
const ADMIN_HREF = `/auth/oidc/start?next=${encodeURIComponent('/admin')}`;

/**
 * The secret rides in the URL fragment, which no server, log or Referer ever sees. It is read once, kept in this tab's
 * session storage across the sign-in round trip, and taken off the address bar.
 */
function takeSecret(): { secret: string; malformed: boolean } {
  let secret = window.location.hash.slice(1);
  try {
    if (secret) sessionStorage.setItem(KEY, secret);
    else secret = sessionStorage.getItem(KEY) ?? readCarried();
  } catch {
    // Storage blocked: the secret lives only as long as this page.
  }
  if (window.location.hash) history.replaceState(null, '', window.location.pathname);
  const ok = INVITE_SECRET.test(secret);
  return { secret: ok ? secret : '', malformed: secret !== '' && !ok };
}

/** Kept for a sign-in link that opens in another tab of this browser: same device only, short-lived, never sent anywhere. */
const CARRY_KEY = 'passbook.invite.carry';
const CARRY_MS = 30 * 60 * 1000;

function readCarried(): string {
  try {
    const raw = localStorage.getItem(CARRY_KEY);
    if (!raw) return '';
    const kept = JSON.parse(raw) as { secret?: unknown; until?: unknown };
    if (
      typeof kept.secret === 'string' &&
      typeof kept.until === 'number' &&
      kept.until > Date.now() &&
      INVITE_SECRET.test(kept.secret)
    ) {
      sessionStorage.setItem(KEY, kept.secret);
      return kept.secret;
    }
    localStorage.removeItem(CARRY_KEY);
  } catch {
    // Unreadable entry: treated as none.
  }
  return '';
}

function carry(secret: string): void {
  try {
    localStorage.setItem(CARRY_KEY, JSON.stringify({ secret, until: Date.now() + CARRY_MS }));
  } catch {
    // Storage blocked: sign-in must then finish in this tab.
  }
}

function forget(): void {
  try {
    localStorage.removeItem(CARRY_KEY);
  } catch {
    // Nothing kept, nothing to forget.
  }
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing kept, nothing to forget.
  }
}

export type InviteView =
  | { kind: 'loading' }
  /** `noSecret`: this browser holds no secret, so the link came from another device. */
  | { kind: 'invalid'; noSecret?: boolean }
  /** `weak`: signed in by email link, which cannot accept. */
  | { kind: 'ready'; preview: InvitationPreview; weak: boolean; canAccept: boolean }
  | { kind: 'accepting'; preview: InvitationPreview }
  | { kind: 'made'; preview: InvitationPreview }
  | { kind: 'joined'; preview: InvitationPreview; accepted: InvitationAccept };

export function useInvite() {
  const [{ secret, malformed }] = useState(takeSecret);
  const { session, isPending: sessionPending, isError: sessionFailed } = useSession();
  const preview = useQuery({
    queryKey: ['invitation', secret],
    queryFn: ({ signal }) =>
      api.post(`${BASE}/preview`, InvitationPreviewSchema, { token: secret }, { signal }),
    enabled: secret !== '',
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const challenge = useChallenge();
  const [phase, setPhase] = useState<'idle' | 'accepting' | 'made' | 'joined'>('idle');
  const [accepted, setAccepted] = useState<InvitationAccept | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [needSignIn, setNeedSignIn] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState<'create' | 'have' | null>(null);
  const started = useRef(false);

  const fail = useCallback((cause: unknown) => {
    if (cause instanceof ApiError && cause.code === 'INVITATION_INVALID') {
      forget();
      setInvalid(true);
    } else if (cause instanceof ApiError && cause.code === 'IDP_SIGN_IN_REQUIRED') {
      setNeedSignIn(true);
    } else if (cause instanceof ApiError && cause.code === 'INVITATION_EMAIL_MISMATCH') {
      // The server's line names the address by its first letter, and says which one to sign in with.
      setError(cause.message);
    } else setError(errorMessage(cause));
  }, []);

  const strong = session?.authenticated === true && isStrongAmr(session.amr);
  const data = preview.data;
  /** Accepting is the person's own click: opening a link, even in a signed-in browser, joins nothing. */
  const accept = useCallback(async () => {
    if (started.current) return;
    started.current = true;
    setError('');
    setPhase('accepting');
    try {
      const result = await api.post(`${BASE}/accept`, InvitationAcceptSchema, { token: secret });
      forget();
      if (result.outcome === 'refresh') {
        goTo(data?.developer ? DEVELOPERS_HREF : ADMIN_HREF);
        return;
      }
      setAccepted(result);
      setPhase('joined');
    } catch (cause) {
      started.current = false;
      setPhase('idle');
      fail(cause);
    }
  }, [secret, fail, data]);

  /** A Turnstile token for the call: the one ready, or the next within a few seconds. */
  const token = useCallback(async () => {
    const now = challenge.takeNow();
    return now ?? (await challenge.wait(CHALLENGE_WAIT_MS));
  }, [challenge]);

  const create = useCallback(async () => {
    setError('');
    setWorking('create');
    // The tab opens inside the click so no blocker stops it; it is pointed at Polaris ID once the link exists.
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    try {
      const turnstileToken = await token();
      if (!turnstileToken) throw new Error(CHALLENGE_FAILED);
      const made = await api.post(`${BASE}/setup`, InvitationSetupSchema, {
        token: secret,
        turnstileToken,
      });
      if (tab) tab.location.href = made.setupUrl;
      else goTo(made.setupUrl);
      setPhase('made');
    } catch (cause) {
      tab?.close();
      fail(cause);
    } finally {
      setWorking(null);
    }
  }, [secret, token, fail]);

  /** Before leaving for /login: the sign-in link may open in a new tab. */
  const stash = useCallback(() => carry(secret), [secret]);

  const have = useCallback(async () => {
    setError('');
    setWorking('have');
    try {
      const turnstileToken = await token();
      if (!turnstileToken) throw new Error(CHALLENGE_FAILED);
      await api.post(`${BASE}/claim-existing`, InvitationClaimSchema, {
        token: secret,
        turnstileToken,
      });
      goTo(POLARIS_HREF);
    } catch (cause) {
      fail(cause);
    } finally {
      setWorking(null);
    }
  }, [secret, token, fail]);

  /** After the Polaris ID is made: a platform link enrols nobody at signup, so the server confirms the address and grants the roles first. */
  const afterSetup = useCallback(async () => {
    if (data?.kind !== 'platform') {
      goTo(POLARIS_HREF);
      return;
    }
    setError('');
    setWorking('have');
    try {
      await api.post(`${BASE}/confirm`, InvitationConfirmSchema, { token: secret });
      forget();
      setAccepted({ outcome: 'joined', kind: 'platform', orgName: null, membership: null });
      setPhase('joined');
    } catch (cause) {
      fail(cause);
      if (cause instanceof ApiError && cause.code === 'IDP_SIGN_IN_REQUIRED') goTo(POLARIS_HREF);
      // Another address made the account: confirming again keeps failing, so the choices come back.
      if (cause instanceof ApiError && cause.code === 'INVITATION_EMAIL_MISMATCH') setPhase('idle');
    } finally {
      setWorking(null);
    }
  }, [data, secret, fail]);

  let view: InviteView;
  if (secret === '') view = { kind: 'invalid', noSecret: !malformed };
  else if (invalid || preview.isError) view = { kind: 'invalid' };
  else if (!data || sessionPending)
    view = sessionFailed ? { kind: 'invalid' } : { kind: 'loading' };
  else if (phase === 'joined' && accepted) view = { kind: 'joined', preview: data, accepted };
  else if (phase === 'accepting') view = { kind: 'accepting', preview: data };
  else if (phase === 'made') view = { kind: 'made', preview: data };
  else
    view = {
      kind: 'ready',
      preview: data,
      weak: session?.authenticated === true || needSignIn,
      // A strong session may accept; once it was refused (another address) the person signs in again instead.
      canAccept: strong && !needSignIn && error === '',
    };

  return {
    view,
    error,
    working,
    accept,
    stash,
    create,
    have,
    afterSetup,
    widget: {
      resetKey: challenge.resetKey,
      onToken: challenge.onToken,
      onError: challenge.onError,
    },
    siteKey: session && !session.authenticated ? session.turnstileSiteKey : '',
  };
}
