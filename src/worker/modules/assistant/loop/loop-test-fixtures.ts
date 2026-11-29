import { vi } from 'vitest';
import { makeOrg, makeUser } from '../../../../../test/helpers/index.ts';
import { first, run } from '../../../platform/db.ts';
import { type Kit, setupKit } from '../../passes/pass-test-fixtures.ts';
import { loadUserAccessRevision } from '../../passes/repo-access-revision.ts';
import { clearSettingsCache } from '../../settings/service.ts';
import { syncOrgUsage } from '../../usage/usage-daily.ts';
import type { RunKind } from '../repo-runs.ts';
import { reserveRun } from '../reserve.ts';
import type { ToolResult, ToolRunner, ToolUse } from '../tools/index.ts';
import { putMessage } from './repo-loop.ts';
import { runAssistant } from './run.ts';
import type { AssistantRunParams, LoopDeps } from './types.ts';

export const NOV15 = Date.UTC(2026, 10, 15, 20, 0, 0);

type Block =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown };

export const text = (t: string): Block => ({ type: 'text', text: t });
export const use = (id: string, name: string, input: unknown = {}): Block => ({
  type: 'tool_use',
  id,
  name,
  input,
});

interface Scripted {
  status: number;
  body: unknown;
}

/** A 200 message. Output tokens price at 10 micro-USD each (Sonnet 5.5), so 1000 output tokens = 1 credit. */
export const message = (
  content: Block[],
  o: { stop?: string; output?: number; input?: number; category?: string } = {},
): Scripted => ({
  status: 200,
  body: {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-5',
    content,
    stop_reason: o.stop ?? (content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'),
    stop_details: o.category ? { type: 'refusal', category: o.category, explanation: null } : null,
    usage: { input_tokens: o.input ?? 100, output_tokens: o.output ?? 100 },
  },
});

export const upstream = (status: number): Scripted => ({
  status,
  body: { type: 'error', error: { type: 'overloaded_error', message: 'overloaded' } },
});

/** Scripted fake model: answers each call from the queue and records the request bodies. */
export function fakeModel() {
  const queue: Scripted[] = [];
  const requests: Array<{ messages: unknown[] }> = [];
  const real = globalThis.fetch;
  const mock = vi.fn(async (_url: unknown, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)) as { messages: unknown[] });
    const next = queue.shift();
    if (!next) throw new Error('fake model: no scripted response left');
    return new Response(JSON.stringify(next.body), {
      status: next.status,
      headers: { 'content-type': 'application/json' },
    });
  });
  return {
    requests,
    calls: () => mock.mock.calls.length,
    script: (...items: Scripted[]) => {
      queue.push(...items);
    },
    install: () => {
      queue.length = 0;
      requests.length = 0;
      mock.mockClear();
      globalThis.fetch = mock as never;
    },
    restore: () => {
      globalThis.fetch = real;
    },
  };
}

/** Fake tool runner: `check_draft` and `finish` succeed; others return their name. */
export function fakeTools(over: Record<string, (u: ToolUse) => ToolResult> = {}) {
  const seen: string[] = [];
  const createTools = (): ToolRunner => async (u) => {
    seen.push(u.name);
    const custom = over[u.name];
    if (custom) return custom(u);
    if (u.name === 'finish')
      return {
        content: 'ok',
        isError: false,
        finish: u.input as NonNullable<ToolResult['finish']>,
      };
    return { content: `${u.name} ok`, isError: false };
  };
  return { seen, createTools };
}

export const finish = (
  id: string,
  input: { outcome: string; summary: string; question?: string },
): Block => use(id, 'finish', input);

export interface Seeded {
  orgId: string;
  runId: string;
  membershipId: string;
  userId: string;
}

export async function setupLoop(): Promise<Kit> {
  const kit = await setupKit();
  (kit.env as { ANTHROPIC_API_KEY?: string }).ANTHROPIC_API_KEY = 'test-key-not-real';
  return kit;
}

export async function resetLoop(kit: Kit): Promise<void> {
  const db = kit.env.DB;
  await run(db, 'DELETE FROM ai_run_messages');
  await run(db, 'DELETE FROM ai_run_turns');
  await run(db, 'DELETE FROM ai_runs');
  await run(db, 'DELETE FROM ai_threads');
  await run(db, "DELETE FROM usage_daily WHERE meter = 'ai_credits'");
  await run(db, "DELETE FROM settings WHERE key LIKE 'ai.%'");
  clearSettingsCache(db);
  kit.clock.set(NOV15);
}

export async function setPlatform(kit: Kit, key: string, value: unknown): Promise<void> {
  await run(
    kit.env.DB,
    `INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES ('platform', ?, ?, NULL, 1)`,
    [key, JSON.stringify(value)],
  );
  clearSettingsCache(kit.env.DB);
}

/** A starter org with an org admin, a reservation carrying that member's principal, and the first message. */
export async function seedRun(kit: Kit, kind: RunKind = 'create'): Promise<Seeded> {
  const db = kit.env.DB;
  const now = kit.clock.now();
  const org = await makeOrg(kit.fx, { preset: 'starter' });
  await syncOrgUsage(kit.ctx, org.id);
  const user = await makeUser(kit.fx);
  const invitationId = kit.fx.ids.id();
  const membershipId = kit.fx.ids.id();
  await run(
    db,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, '["org_admin"]', ?, ?, ?, ?)`,
    [invitationId, org.id, user.primaryEmail, kit.fx.ids.token(), now, now + 3600_000, now],
  );
  await run(
    db,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, '["org_admin"]', ?)`,
    [membershipId, org.id, user.id, invitationId, now],
  );
  const orgRev = await first<{ access_revision: number }>(
    db,
    'SELECT access_revision FROM orgs WHERE id = ?',
    [org.id],
  );
  const principal = {
    kind: 'membership',
    membershipId,
    userId: user.id,
    userAccessRevision: (await loadUserAccessRevision(db, user.id)) ?? 0,
    orgAccessRevision: orgRev?.access_revision ?? 1,
  };
  const reserved = await reserveRun(kit.ctx, {
    orgId: org.id,
    userId: user.id,
    kind,
    principal: JSON.stringify(principal),
    thread: { id: kit.fx.ids.id(), targetKind: 'new', targetId: null },
  });
  await putMessage(db, {
    id: kit.fx.ids.id(),
    orgId: org.id,
    runId: reserved.runId,
    threadId: reserved.threadId,
    now,
    seq: 0,
    role: 'user',
    content: 'A loyalty card for a coffee shop',
  });
  return { orgId: org.id, runId: reserved.runId, membershipId, userId: user.id };
}

export const revokeMember = (kit: Kit, s: Seeded) =>
  run(kit.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE id = ?', [
    kit.clock.now(),
    s.membershipId,
  ]);

/** The run's principal becomes a live member holding only `role` (never an org admin). */
export async function startedBy(kit: Kit, s: Seeded, role: 'pass_operator' | 'template_author') {
  const db = kit.env.DB;
  const now = kit.clock.now();
  const user = await makeUser(kit.fx);
  const invitationId = kit.fx.ids.id();
  const membershipId = kit.fx.ids.id();
  await run(
    db,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      invitationId,
      s.orgId,
      user.primaryEmail,
      JSON.stringify([role]),
      kit.fx.ids.token(),
      now,
      now + 3600_000,
      now,
    ],
  );
  await run(
    db,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [membershipId, s.orgId, user.id, invitationId, JSON.stringify([role]), now],
  );
  const org = await first<{ access_revision: number }>(
    db,
    'SELECT access_revision FROM orgs WHERE id = ?',
    [s.orgId],
  );
  await run(db, 'UPDATE ai_runs SET principal = ? WHERE id = ?', [
    JSON.stringify({
      kind: 'membership',
      membershipId,
      userId: user.id,
      userAccessRevision: (await loadUserAccessRevision(db, user.id)) ?? 0,
      orgAccessRevision: org?.access_revision ?? 1,
    }),
    s.runId,
  ]);
}

/** The run's principal becomes a key or a platform admin, which a run never accepts. */
export const startedByOther = (kit: Kit, s: Seeded, principal: object) =>
  run(kit.env.DB, 'UPDATE ai_runs SET principal = ? WHERE id = ?', [
    JSON.stringify(principal),
    s.runId,
  ]);

/** Runs the workflow body with `step.do` executing its callback directly, and records the step names. */
export function stepper(onStep?: (name: string) => Promise<void> | void) {
  const names: string[] = [];
  const step = {
    do: async (name: string, _config: unknown, fn?: () => Promise<unknown>) => {
      names.push(name);
      await onStep?.(name);
      return (fn ?? (_config as () => Promise<unknown>))();
    },
  };
  return { names, step: step as never };
}

export const sleeps: number[] = [];
export const sleepRecorder = async (ms: number): Promise<void> => {
  sleeps.push(ms);
};

export function drive(
  kit: Kit,
  s: Seeded,
  deps: LoopDeps,
  stepped: ReturnType<typeof stepper> = stepper(),
) {
  const params: AssistantRunParams = { orgId: s.orgId, runId: s.runId };
  return runAssistant(kit.env, params, stepped.step, undefined, {
    clock: kit.clock,
    sleep: sleepRecorder,
    ...deps,
  });
}
