import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  type KitPiece,
  type KitPrintRequest,
  KitPrintRequestSchema,
} from '../../../shared/contracts/scan-practice.ts';
import { modeOf } from '../../platform/auth.ts';
import { UnauthenticatedError, ValidationError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import { type ServiceContext, serviceContext } from '../../platform/service-context.ts';
import { authOf } from '../passes/http.ts';
import type { ScanningSessionRow } from '../scan/repo-scanning-sessions.ts';
import { assertWritable } from '../scan/scanning-session-fence.ts';
import { loadScanningSession } from '../scan/scanning-sessions.ts';
import { sessionAuthority } from '../scan/target-authority.ts';
import { loadLobbyCard, loadPocketCards } from './staff-kit-cards-load.ts';
import { renderDoorGuide } from './staff-kit-door.ts';
import { renderLobbyCard } from './staff-kit-lobby.ts';
import { renderPocketCards } from './staff-kit-pocket.ts';
import { renderPracticePack } from './staff-kit-practice.ts';
import { loadPracticeInput } from './staff-kit-practice-session.ts';
import { loadDoorInput } from './staff-kit-session.ts';

const pdf = (bytes: Uint8Array, name: string) =>
  new Response(bytes, {
    headers: {
      'content-type': 'application/pdf',
      'cache-control': 'private, no-store',
      'content-disposition': `attachment; filename="${name}.pdf"`,
      'x-content-type-options': 'nosniff',
    },
  });

/** One print route: the request is checked, the session loaded and authorised, the org's render budget charged. */
function printRoute<T>(
  router: ReturnType<typeof createRouter>,
  o: {
    path: string;
    summary: string;
    /** The request names exactly one of these. */
    pieces: readonly KitPiece[];
    refuse: string;
    load: (
      ctx: ServiceContext,
      row: ScanningSessionRow,
      req: KitPrintRequest,
      piece: KitPiece,
    ) => Promise<T>;
    render: (ctx: ServiceContext, input: T, req: KitPrintRequest) => Promise<Uint8Array>;
    name: (piece: KitPiece) => string;
  },
): void {
  register(
    router,
    'scanners',
    {
      method: 'post',
      path: o.path,
      summary: o.summary,
      params: IdParamSchema,
      body: KitPrintRequestSchema,
      binary: 'application/pdf',
    },
    async (c) => {
      const ctx = serviceContext(c);
      const req = c.req.valid('json');
      const auth = authOf(c);
      if (auth.kind !== 'session') throw new UnauthenticatedError();
      const asked = o.pieces.filter((p) => req.pieces.includes(p));
      const piece = asked[0];
      if (!piece || asked.length > 1) throw new ValidationError(o.refuse);
      const row = await loadScanningSession(ctx, c.req.valid('param').id, modeOf(auth));
      await sessionAuthority(ctx, auth, row.org_id, 'scanning:read');
      assertWritable(row);
      await enforceRateLimit(ctx.env, 'RL_TEMPLATE_UPLOAD', `staff-kit:org:${row.org_id}`);
      return pdf(await o.render(ctx, await o.load(ctx, row, req, piece), req), o.name(piece));
    },
  );
}

/** The staff kit pieces as PDFs for one scanning session: the Door guide, the pocket cards and the Lobby card. */
export function registerStaffKitRoutes(router: ReturnType<typeof createRouter>): void {
  printRoute(router, {
    path: '/{id}/staff-kit/door-guide',
    summary: 'The Door guide for a session as a PDF',
    pieces: ['door_guide', 'practice_pack'],
    refuse: 'Print the Door guide or the Practice pack, one at a time.',
    name: (piece) => (piece === 'practice_pack' ? 'rehearsal-guide' : 'door-guide'),
    load: async (ctx, row, req, piece) =>
      piece === 'practice_pack'
        ? { pack: await loadPracticeInput(ctx, row, req) }
        : { door: await loadDoorInput(ctx, row, req) },
    render: (ctx, input, req) =>
      input.pack
        ? renderPracticePack(ctx.env.ASSETS, input.pack, { greyscale: req.greyscale === true })
        : renderDoorGuide(ctx.env.ASSETS, input.door, {
            paper: req.paper,
            copies: req.stations.door ?? 1,
            greyscale: req.greyscale === true,
          }),
  });
  printRoute(router, {
    path: '/{id}/staff-kit/pocket-cards',
    summary: 'The pocket cards for a session as a PDF',
    pieces: ['pocket_cards'],
    refuse: 'That piece is not in the request.',
    name: () => 'pocket-cards',
    load: loadPocketCards,
    render: (ctx, input, req) =>
      renderPocketCards(ctx.env.ASSETS, input, { greyscale: req.greyscale === true }),
  });
  printRoute(router, {
    path: '/{id}/staff-kit/lobby-card',
    summary: 'The Lobby card for a session as a PDF',
    pieces: ['kiosk_card'],
    refuse: 'That piece is not in the request.',
    name: () => 'lobby-card',
    load: loadLobbyCard,
    render: (ctx, input, req) =>
      renderLobbyCard(ctx.env.ASSETS, input, { greyscale: req.greyscale === true }),
  });
}
