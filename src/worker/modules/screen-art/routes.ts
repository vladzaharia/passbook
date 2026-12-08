import type { Context } from 'hono';
import { defaultBodyLimit } from '../../platform/body-limit.ts';
import type { AppBindings } from '../../platform/context.ts';
import { createRouter } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { orgIdOf } from '../passes/http.ts';
import { screenArtImages } from './images.ts';
import type { ScreenArtUploadHooks } from './ports.ts';
import { actorOf, registerArtRoutes } from './routes-art.ts';
import { registerMarkUpload } from './routes-marks.ts';
import { type PosterRouteDeps, registerPosterUpload } from './routes-posters.ts';
import { createScreenArtStore } from './store.ts';

/** The upload paths take their own cap in the handler; every other path keeps the default. */
export const screenArtRoutes = createRouter({ bodyLimit: false });
screenArtRoutes.use('*', defaultBodyLimit(/\/(posters|marks)$/));

const hooks: ScreenArtUploadHooks = {
  async noticeKeyUpload() {},
};

const upload: PosterRouteDeps = {
  auth: {
    scope: 'screen-art:write',
    orgSso: 'scoped',
    feature: { key: 'scanning.display', testWaived: true },
  },
  principal(c: Context<AppBindings>) {
    const auth = c.get('auth');
    const orgId = orgIdOf(auth, c.req.query('orgId'));
    return { orgId, actor: actorOf(auth) };
  },
  store: (c) => createScreenArtStore(serviceContext(c)),
  images: (c) => screenArtImages(c.env.IMAGES),
  hooks: () => hooks,
};

registerPosterUpload(screenArtRoutes, upload);
registerMarkUpload(screenArtRoutes, upload);
registerArtRoutes(screenArtRoutes);
