import { PERSONA_IDS } from '../../../shared/staff-training/personas.ts';
import { doorInput } from './staff-kit-fixtures.ts';
import type { PracticeInput, PracticeTemplate } from './staff-kit-practice-input.ts';

const TEMPLATES: PracticeTemplate[] = [
  { id: 't1', name: 'Member', forms: ['wallet', 'page', 'card', 'paper'], paperSize: 'letter' },
  { id: 't2', name: 'Day pass', forms: ['wallet', 'page', 'card'], paperSize: null },
  { id: 't3', name: 'Guest', forms: ['wallet', 'page'], paperSize: null },
  { id: 't4', name: 'Trial', forms: ['wallet', 'card', 'paper'], paperSize: 'half' },
  { id: 't5', name: 'Staff', forms: ['wallet', 'page', 'card'], paperSize: null },
  { id: 't6', name: 'Class pack', forms: ['wallet', 'page', 'card', 'paper'], paperSize: 'a5' },
];

/** A Practice pack input for tests: 'min' is Scanner only with two templates, 'max' every role and module. */
export function practiceInput(
  load: 'min' | 'typical' | 'max' = 'typical',
  paper: PracticeInput['paper'] = 'letter',
): PracticeInput {
  const door = doorInput(load === 'max' ? 'max' : 'typical');
  const templates = TEMPLATES.slice(0, load === 'min' ? 2 : load === 'max' ? 6 : 3);
  return {
    door: {
      ...door,
      setup: {
        ...door.setup,
        roles: load === 'min' ? ['scanner'] : ['scanner', 'desk', 'manager', 'kiosk'],
      },
    },
    title: load === 'max' ? 'Northwind Staff Rehearsal Guide' : 'Rehearsal Guide',
    preset: 'gym',
    paper,
    templates,
    codes: {
      byPersona: Object.fromEntries(PERSONA_IDS.map((p) => [p, `TEST-${p.toUpperCase()}-4F2K`])),
      byTemplate: Object.fromEntries(
        templates.map((t) => [t.id, `TEST-${t.id.toUpperCase()}-7H3M`]),
      ),
      notFound: 'TEST-NOTFOUND-9R5T',
    },
    lobby: load !== 'min',
  };
}
