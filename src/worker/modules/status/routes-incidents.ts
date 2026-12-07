import type { Context } from 'hono';
import {
  AdminIncidentSchema,
  EditIncidentSchema,
  EditIncidentUpdateSchema,
  IdParamSchema,
  IncidentListQuerySchema,
  IncidentListSchema,
  IncidentUpdateParamSchema,
  OpenIncidentSchema,
  PostIncidentUpdateSchema,
  ResolveIncidentSchema,
} from '../../../shared/contracts/index.ts';
import { platformActorOf } from '../../platform/actor.ts';
import type { AppBindings } from '../../platform/context.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestActor } from '../audit/http.ts';
import {
  getIncident,
  listIncidents,
  openIncident,
  resolveIncident,
  withdrawIncident,
} from './incidents.ts';
import { editIncident, editUpdate } from './incidents-edit.ts';
import { postUpdate } from './incidents-update.ts';
import { type AdminIncident, forViewer } from './incidents-view.ts';
import { purgePublicStatus } from './public-cache.ts';

export const statusIncidentRoutes = createRouter();

/** Clients that always send a JSON content-type may send no body: read it as `{}` before validation. */
statusIncidentRoutes.use('/incidents/:id/resolve', async (c, next) => {
  const type = c.req.header('content-type') ?? '';
  if (type.includes('json') && (await c.req.raw.clone().text()).trim() === '')
    c.req.raw = new Request(c.req.raw, { body: '{}' });
  await next();
});

const auth = { platform: 'platform:status', key: true } as const;
const TAG = 'status';

/** The note as this caller may see it: a key never reads a personal organization's name. */
const shown = async (c: Context<AppBindings>, note: AdminIncident) =>
  (await forViewer(c.env.DB, [note], c.var.auth?.kind !== 'session'))[0] as AdminIncident;

/** A note on the public page changed text or left it: this colo stops serving the old page now. */
const purgeIfPublic = async (c: Context<AppBindings>, audience: 'all' | 'orgs') => {
  if (audience === 'all') await purgePublicStatus(c);
};

register(
  statusIncidentRoutes,
  TAG,
  {
    method: 'get',
    auth,
    path: '/incidents',
    summary: 'Every incident note, filtered and paged, with updates and target orgs',
    query: IncidentListQuerySchema,
    response: IncidentListSchema,
  },
  async (c) =>
    c.json(
      await listIncidents(serviceContext(c), c.req.valid('query'), c.var.auth?.kind !== 'session'),
    ),
);
register(
  statusIncidentRoutes,
  TAG,
  {
    method: 'get',
    auth,
    path: '/incidents/{id}',
    summary: 'One incident note, with its updates and target orgs',
    description:
      'Returns the incident with its updates, newest first, and the organizations it targets. A withdrawn incident is still readable by id.',
    params: IdParamSchema,
    response: AdminIncidentSchema,
  },
  async (c) =>
    c.json(
      await getIncident(serviceContext(c), c.req.valid('param').id, c.var.auth?.kind !== 'session'),
    ),
);
register(
  statusIncidentRoutes,
  TAG,
  {
    method: 'post',
    auth,
    path: '/incidents',
    summary: 'Open an incident note: platform-wide, or for named organizations',
    body: OpenIncidentSchema,
    status: 201,
    response: AdminIncidentSchema,
  },
  async (c) =>
    c.json(
      await shown(
        c,
        await openIncident(
          serviceContext(c),
          requestActor(c),
          c.req.valid('json'),
          platformActorOf(c, { scope: 'platform:status' }),
        ),
      ),
      201,
    ),
);
register(
  statusIncidentRoutes,
  TAG,
  {
    method: 'post',
    auth,
    path: '/incidents/{id}/updates',
    summary: 'Post an update on an open incident note',
    params: IdParamSchema,
    body: PostIncidentUpdateSchema,
    status: 201,
    response: AdminIncidentSchema,
  },
  async (c) =>
    c.json(
      await shown(
        c,
        await postUpdate(
          serviceContext(c),
          requestActor(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
      201,
    ),
);
register(
  statusIncidentRoutes,
  TAG,
  {
    method: 'post',
    auth,
    path: '/incidents/{id}/resolve',
    summary: 'Resolve an incident note',
    params: IdParamSchema,
    body: ResolveIncidentSchema,
    bodyOptional: true,
    response: AdminIncidentSchema,
  },
  async (c) =>
    c.json(
      await shown(
        c,
        await resolveIncident(
          serviceContext(c),
          requestActor(c),
          c.req.valid('param').id,
          c.req.valid('json')?.body,
        ),
      ),
    ),
);
register(
  statusIncidentRoutes,
  TAG,
  {
    method: 'patch',
    auth,
    path: '/incidents/{id}',
    summary: 'Edit an incident note: its title, or the organizations of an open targeted note',
    params: IdParamSchema,
    body: EditIncidentSchema,
    response: AdminIncidentSchema,
  },
  async (c) => {
    const note = await editIncident(
      serviceContext(c),
      requestActor(c),
      c.req.valid('param').id,
      c.req.valid('json'),
      platformActorOf(c, { scope: 'platform:status' }),
    );
    await purgeIfPublic(c, note.audience);
    return c.json(await shown(c, note));
  },
);
register(
  statusIncidentRoutes,
  TAG,
  {
    method: 'patch',
    auth,
    path: '/incidents/{id}/updates/{updateId}',
    summary: 'Edit the text of an update within a day of posting',
    params: IncidentUpdateParamSchema,
    body: EditIncidentUpdateSchema,
    response: AdminIncidentSchema,
  },
  async (c) => {
    const { id, updateId } = c.req.valid('param');
    const note = await editUpdate(
      serviceContext(c),
      requestActor(c),
      id,
      updateId,
      c.req.valid('json'),
    );
    await purgeIfPublic(c, note.audience);
    return c.json(await shown(c, note));
  },
);
register(
  statusIncidentRoutes,
  TAG,
  {
    method: 'post',
    auth,
    path: '/incidents/{id}/withdraw',
    summary: 'Withdraw an incident note from every surface. This cannot be undone',
    params: IdParamSchema,
    response: AdminIncidentSchema,
  },
  async (c) => {
    const note = await withdrawIncident(
      serviceContext(c),
      requestActor(c),
      c.req.valid('param').id,
    );
    await purgeIfPublic(c, note.audience);
    return c.json(await shown(c, note));
  },
);
