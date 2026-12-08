import type {
  KitPrintRequest,
  TrainingRole,
  TrainingSetup,
} from '../../../shared/contracts/scan-practice.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { undoWindowMinutes } from '../scan/outcome.ts';
import type { ScanningSessionRow } from '../scan/repo-scanning-sessions.ts';
import { lobbyHours } from './repo-staff-kit-lobby.ts';
import { CARD_COPY } from './staff-kit-cards-copy.ts';
import { weekLines } from './staff-kit-cards-hours.ts';
import { backRows, footLine, frontRows } from './staff-kit-cards-rows.ts';
import type { DoorInput } from './staff-kit-door-p1.ts';
import { COPY_VERSION, editionOf } from './staff-kit-edition.ts';
import type { KitMeta } from './staff-kit-furniture.ts';
import type { LobbyInput } from './staff-kit-lobby.ts';
import type { CardsInput } from './staff-kit-pocket.ts';
import type { CardContent, CardStock } from './staff-kit-pocket-ui.ts';
import { loadDoorInput } from './staff-kit-session.ts';

/** CR80 keeps the top three situations on its back. */
const CR80_BACK_ROWS = 3;

/** The brand and session words that every card carries, hashed with the content that follows. */
const identity = (m: KitMeta, req: KitPrintRequest) => ({
  org: m.orgName,
  accent: m.accent,
  mark: m.mark,
  session: m.sessionName,
  greyscale: req.greyscale === true,
  paper: req.paper,
  copy: COPY_VERSION,
  cardCopy: CARD_COPY,
});

/** What one role's card prints: the front, the foot and the back rows (three on a CR80). */
export function cardContent(
  role: TrainingRole,
  stock: CardStock,
  door: DoorInput,
  setup: TrainingSetup,
  undo: number,
): CardContent {
  const back = backRows(role, {
    doorRows: door.doorRows,
    modules: door.modules,
    preset: setup.preset,
    houseRules: setup.houseRules,
    replaced: setup.replacedRows,
    roles: setup.roles,
    codes: door.codes,
    greenlight: door.greenlight,
  });
  return {
    role,
    front: role === 'kiosk' ? [] : frontRows(role, door.modules, stock === 'badge_insert'),
    lobby: role === 'kiosk' ? CARD_COPY.lobbySentences : [],
    foot: footLine(role, undo),
    back: stock === 'cr80' ? back.slice(0, CR80_BACK_ROWS) : back,
  };
}

/** The pocket cards of a session: one piece per copy of each selected role. */
export async function loadPocketCards(
  ctx: ServiceContext,
  row: ScanningSessionRow,
  req: KitPrintRequest,
): Promise<CardsInput> {
  const door = await loadDoorInput(ctx, row, req);
  const undo = await undoWindowMinutes(ctx);
  const stock = req.cardStock;
  const contentOf = (role: TrainingRole) => cardContent(role, stock, door, req.setup, undo);
  const cards = req.setup.roles.flatMap((role) =>
    Array.from({ length: req.cards[role] ?? 1 }, () => contentOf(role)),
  );
  const edition = editionOf({ kind: 'pocket', stock, cards, ...identity(door.meta, req) });
  return { meta: { ...door.meta, edition }, stock, paper: req.paper, cards };
}

/** The Lobby card of a session: its staffed hours come from the newest Lobby paired to it. */
export async function loadLobbyCard(
  ctx: ServiceContext,
  row: ScanningSessionRow,
  req: KitPrintRequest,
): Promise<LobbyInput> {
  const door = await loadDoorInput(ctx, row, req);
  const lobby = await lobbyHours(ctx.env.DB, row.org_id, row.mode, row.id);
  const hours = weekLines(lobby?.hours ?? row.hours, row.time_zone, ctx.clock.now());
  if (hours.length > 0 && lobby?.name)
    hours.push(CARD_COPY.hoursFrom.replace('{name}', lobby.name));
  const outside = lobby?.unstaffedText ?? null;
  const edition = editionOf({
    kind: 'lobby',
    hours,
    outside,
    size: req.size,
    ...identity(door.meta, req),
  });
  return {
    meta: { ...door.meta, edition },
    paper: req.paper,
    copies: req.stations.kiosk ?? 1,
    hours,
    outside,
  };
}
