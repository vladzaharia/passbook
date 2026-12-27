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
} from '../../../shared/contracts/scan-profile-desk.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { openDeskCase } from '../people/desk.ts';
import { cancelDeskCase, cancelDeskChallenge } from '../people/desk-cancel.ts';
import { createDeskChallenge } from '../people/desk-challenge.ts';
import { readDeskReceipt } from '../people/desk-receipt.ts';
import { scanActorOf } from './guard.ts';

export function registerProfileDeskRoutes(routes: ReturnType<typeof createRouter>) {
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
}
