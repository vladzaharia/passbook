import { z } from 'zod';
import {
  LessonProgressSchema,
  MyLessonProgressSchema,
  SetLessonProgressSchema,
  TourIdSchema,
} from '../../../shared/contracts/tours.ts';
import { currentUserId, modeFromRequest } from '../../platform/auth.ts';
import type { AuthContext } from '../../platform/auth-types.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { listMyTours, setMyTour } from './service.ts';

type Router = ReturnType<typeof createRouter>;

/** Console tour progress: signed-in people only, never a key; an email link has no console. */
export function registerMyTours(router: Router): void {
  register(
    router,
    'me',
    {
      method: 'get',
      path: '/tours',
      summary: 'My console tours',
      auth: { human: true },
      response: MyLessonProgressSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(await listMyTours(serviceContext(c), currentUserId(c)));
    },
  );
  register(
    router,
    'me',
    {
      method: 'put',
      path: '/tours/{tourId}',
      summary: 'Record my progress in a console tour',
      auth: { human: true },
      params: z.object({ tourId: TourIdSchema }),
      query: z.strictObject({ orgId: z.string().min(1).max(64).optional() }),
      body: SetLessonProgressSchema,
      response: LessonProgressSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(
        await setMyTour(
          serviceContext(c),
          { ...(c.var.auth as AuthContext), mode: modeFromRequest(c) },
          currentUserId(c),
          c.req.valid('param').tourId,
          c.req.valid('json'),
          c.req.valid('query').orgId,
        ),
      );
    },
  );
}
