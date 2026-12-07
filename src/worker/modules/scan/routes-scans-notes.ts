import { z } from 'zod';
import {
  PassNoteRequestSchema,
  PassNoteSchema,
  PassNotesSchema,
} from '../../../shared/contracts/scan-history.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { orgIdOf } from '../passes/http.ts';
import { keyAddNote, keyNotes } from './notes-tenant.ts';

const PassParam = z.object({ passId: z.string().min(1).max(64) });

function keyOf(auth: AuthContext | undefined) {
  // The console reaches notes through the scanner routes; these are for an organization's API key.
  if (auth?.kind !== 'api_key') throw new ForbiddenError();
  return auth;
}

/** `/scans/passes/{passId}/notes` for org API keys: `scans:read` reads, `scans:write` adds. */
export function registerKeyNoteRoutes(routes: ReturnType<typeof createRouter>): void {
  register(
    routes,
    'scans',
    {
      method: 'get',
      path: '/passes/{passId}/notes',
      summary: "A person's staff notes (API keys)",
      params: PassParam,
      response: PassNotesSchema,
    },
    async (c) => {
      const auth = keyOf(c.var.auth);
      return c.json(
        await keyNotes(
          serviceContext(c),
          auth,
          orgIdOf<string>(auth, undefined),
          c.req.valid('param').passId,
        ),
      );
    },
  );
  register(
    routes,
    'scans',
    {
      method: 'post',
      path: '/passes/{passId}/notes',
      summary: 'Add a staff note (API keys)',
      params: PassParam,
      body: PassNoteRequestSchema,
      response: PassNoteSchema,
    },
    async (c) => {
      const auth = keyOf(c.var.auth);
      return c.json(
        await keyAddNote(
          serviceContext(c),
          auth,
          orgIdOf<string>(auth, undefined),
          c.req.valid('param').passId,
          c.req.valid('json'),
        ),
      );
    },
  );
}
