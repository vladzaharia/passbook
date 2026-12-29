import {
  DeskCancelledSchema,
  DeskCancelSchema,
  DeskCaseSchema,
  DeskChallengeCancelledSchema,
  DeskChallengeCancelSchema,
  DeskChallengeResultSchema,
  DeskChallengeSchema,
  DeskOpenSchema,
  DeskReceiptResultSchema,
  DeskReceiptSchema,
  DeskResetCancelSchema,
  DeskResetOutcomeResultSchema,
  DeskResetOutcomeSchema,
  DeskResetTargetResultSchema,
  DeskResetTargetSchema,
  DeskResetViewSchema,
  DeskResolveResultSchema,
  DeskResolveSchema,
} from '../../../shared/contracts/scan-profile-desk.ts';
import { StaffProfileViewSchema } from '../../../shared/contracts/scan-profile-view.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { openDeskCase } from '../people/desk.ts';
import { cancelDeskCase, cancelDeskChallenge } from '../people/desk-cancel.ts';
import { createDeskChallenge } from '../people/desk-challenge.ts';
import { readDeskReceipt } from '../people/desk-receipt.ts';
import { resolveDeskCase } from '../people/desk-resolve.ts';
import { scanActorOf } from './guard.ts';
import { openResetView, recordResetOutcome } from './profile-reset.ts';
import { cancelReset } from './profile-reset-cancel.ts';
import { bindResetTarget } from './profile-reset-target.ts';
import { registerCardRoutes } from './routes-card-only.ts';

export function registerProfileDeskRoutes(routes: ReturnType<typeof createRouter>) {
  registerCardRoutes(routes);
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/reset-target',
      summary: 'Bind an approved reset to a staffed presentation',
      body: DeskResetTargetSchema,
      response: DeskResetTargetResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await bindResetTarget(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/challenge',
      summary: 'Create a private attended handoff',
      body: DeskChallengeSchema,
      response: DeskChallengeResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await createDeskChallenge(serviceContext(c), scanActorOf(c), c.req.valid('json')),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/open',
      summary: 'Open an attended desk case',
      body: DeskOpenSchema,
      response: DeskCaseSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await openDeskCase(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/cancel',
      summary: 'Cancel an attended desk case',
      body: DeskCancelSchema,
      response: DeskCancelledSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await cancelDeskCase(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/receipt',
      summary: 'Recover an attended case receipt',
      body: DeskReceiptSchema,
      response: DeskReceiptResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await readDeskReceipt(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/challenge/cancel',
      summary: 'Cancel a pending handoff',
      body: DeskChallengeCancelSchema,
      response: DeskChallengeCancelledSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await cancelDeskChallenge(serviceContext(c), scanActorOf(c), c.req.valid('json')),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/resolve',
      summary: 'Resolve an attended desk case',
      body: DeskResolveSchema,
      response: DeskResolveResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await resolveDeskCase(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/reset-view',
      summary: 'Open a fresh reset review',
      body: DeskResetViewSchema,
      response: StaffProfileViewSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await openResetView(serviceContext(c), scanActorOf(c), c.req.valid('json').invitationId),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/reset-outcome',
      summary: 'Record a fresh reset review',
      body: DeskResetOutcomeSchema,
      response: DeskResetOutcomeResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await recordResetOutcome(serviceContext(c), scanActorOf(c), c.req.valid('json')),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/reset-cancel',
      summary: 'Cancel a fresh desk request',
      body: DeskResetCancelSchema,
      response: DeskChallengeCancelledSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await cancelReset(serviceContext(c), scanActorOf(c), c.req.valid('json').invitationId),
      );
    },
  );
}
