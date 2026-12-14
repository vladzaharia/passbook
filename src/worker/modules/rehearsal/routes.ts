import type { Context } from 'hono';
import {
  PracticeDiscardRequestSchema,
  PracticeDiscardSchema,
  PracticeItemSchema,
  PracticeKeepRequestSchema,
  PracticeKeptSchema,
  PracticeKitRequestSchema,
  PracticeKitSchema,
  PracticeListQuerySchema,
  PracticeListSchema,
  PracticeMarkRequestSchema,
  PracticeObservedQuerySchema,
  PracticeObservedSchema,
  PracticeOrgQuerySchema,
} from '../../../shared/contracts/rehearsal.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { NotFoundError, UnauthenticatedError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { keepPractice, listPractice, makeKit, markPractice } from './service.ts';
import { discardPractice } from './service-discard.ts';
import { observedSince } from './service-observed.ts';

export const practiceRoutes = createRouter();

/** A signed-in person in Test mode; `REHEARSAL_ENABLED=0` is the kill switch. */
function sessionOf(c: Context<AppBindings>): SessionAuth {
  if (c.env.REHEARSAL_ENABLED === '0') throw new NotFoundError('Not found.');
  const auth = c.var.auth;
  if (auth?.kind !== 'session') throw new UnauthenticatedError();
  return auth;
}

// A person's call, never a key's; the lesson's own capabilities are proved in the service.
const HUMAN = { human: true, requestMode: true } as const;

register(
  practiceRoutes,
  'rehearsal',
  {
    method: 'get',
    path: '/',
    summary: 'List my practice items',
    auth: HUMAN,
    query: PracticeListQuerySchema,
    response: PracticeListSchema,
  },
  async (c) => {
    const { orgId, lessonId } = c.req.valid('query');
    c.header('Cache-Control', 'private, no-store');
    return c.json(await listPractice(serviceContext(c), sessionOf(c), orgId, lessonId));
  },
);

register(
  practiceRoutes,
  'rehearsal',
  {
    method: 'post',
    path: '/kit',
    summary: 'Make the practice kit of a lesson',
    auth: HUMAN,
    query: PracticeOrgQuerySchema,
    body: PracticeKitRequestSchema,
    response: PracticeKitSchema,
  },
  async (c) => {
    const { orgId } = c.req.valid('query');
    const { lessonId, pieces } = c.req.valid('json');
    c.header('Cache-Control', 'no-store');
    return c.json(await makeKit(serviceContext(c), sessionOf(c), orgId, lessonId, pieces));
  },
);

register(
  practiceRoutes,
  'rehearsal',
  {
    method: 'post',
    path: '/items',
    summary: 'Mark something I made in a lesson as practice',
    auth: HUMAN,
    query: PracticeOrgQuerySchema,
    body: PracticeMarkRequestSchema,
    response: PracticeItemSchema,
  },
  async (c) => {
    const { orgId } = c.req.valid('query');
    c.header('Cache-Control', 'no-store');
    return c.json(await markPractice(serviceContext(c), sessionOf(c), orgId, c.req.valid('json')));
  },
);

register(
  practiceRoutes,
  'rehearsal',
  {
    method: 'post',
    path: '/keep',
    summary: 'Keep what a lesson made',
    auth: HUMAN,
    query: PracticeOrgQuerySchema,
    body: PracticeKeepRequestSchema,
    response: PracticeKeptSchema,
  },
  async (c) => {
    const { orgId } = c.req.valid('query');
    const { lessonId } = c.req.valid('json');
    c.header('Cache-Control', 'no-store');
    return c.json(await keepPractice(serviceContext(c), sessionOf(c), orgId, lessonId));
  },
);

register(
  practiceRoutes,
  'rehearsal',
  {
    method: 'post',
    path: '/discard',
    summary: 'Discard what a lesson made',
    auth: HUMAN,
    query: PracticeOrgQuerySchema,
    body: PracticeDiscardRequestSchema,
    response: PracticeDiscardSchema,
  },
  async (c) => {
    // No route limiter: the platform per-session limit (RL_SESSION) already covers this route.
    const { orgId } = c.req.valid('query');
    const { lessonId } = c.req.valid('json');
    c.header('Cache-Control', 'no-store');
    return c.json(await discardPractice(serviceContext(c), sessionOf(c), orgId, lessonId));
  },
);

register(
  practiceRoutes,
  'rehearsal',
  {
    method: 'get',
    path: '/observed',
    summary: 'What I did in Test since a lesson started',
    auth: { ...HUMAN, orgSso: 'scoped' },
    query: PracticeObservedQuerySchema,
    response: PracticeObservedSchema,
  },
  async (c) => {
    const { orgId, lessonId, kind } = c.req.valid('query');
    c.header('Cache-Control', 'private, no-store');
    return c.json(await observedSince(serviceContext(c), sessionOf(c), orgId, lessonId, kind));
  },
);
