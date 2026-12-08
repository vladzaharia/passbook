import type { TrainingRole, TrainingSetup } from '../../../shared/contracts/scan-practice.ts';
import { cardContent } from './staff-kit-cards-load.ts';
import { doorInput, worst } from './staff-kit-fixtures.ts';
import type { LobbyInput } from './staff-kit-lobby.ts';
import type { CardsInput } from './staff-kit-pocket.ts';
import type { CardStock } from './staff-kit-pocket-ui.ts';

const ROLES: TrainingRole[] = ['scanner', 'desk', 'kiosk', 'manager'];

/** A training setup for tests: every role on, the gym preset, house rules at the load's size. */
export function cardSetup(
  load: 'typical' | 'max' | 'all',
  replaced: TrainingSetup['replacedRows'] = {},
): TrainingSetup {
  const door = doorInput(load);
  return {
    roles: ROLES,
    preset: 'gym',
    modulesOn: [],
    modulesOff: [],
    houseRules: door.setup.houseRules,
    contacts: door.setup.contacts,
    replacedRows: replaced,
    requirePractice: 'off',
  };
}

/** Pocket cards for tests: one piece per role. */
export function cardsInput(
  stock: CardStock,
  load: 'typical' | 'max' | 'all' = 'typical',
  replaced: TrainingSetup['replacedRows'] = {},
): CardsInput {
  const door = doorInput(load);
  const setup = cardSetup(load, replaced);
  return {
    meta: { ...door.meta, edition: 'AB23' },
    stock,
    paper: 'letter',
    cards: ROLES.map((r) => cardContent(r, stock, { ...door, setup }, setup, 15)),
  };
}

/** The Lobby card for tests. */
export function lobbyInput(
  load: 'typical' | 'max' | 'all' = 'typical',
  size: 'standard' | 'large' = 'standard',
): LobbyInput {
  const door = doorInput(load, size);
  return {
    meta: door.meta,
    paper: 'letter',
    copies: 2,
    hours:
      load === 'max'
        ? ['Mon to Fri: 6 am to 10 pm', 'Sat, Sun: 8 am to 6 pm, 7 pm to 9 pm']
        : ['Mon to Sun: 6 am to 10 pm'],
    outside: load === 'max' ? worst('Back at', 80) : 'Back soon',
  };
}
