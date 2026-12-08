import { PERSONA_IDS } from '../../../shared/staff-training/personas.ts';
import { doorInput } from './staff-kit-fixtures.ts';
import type { PracticeInput, PracticeTemplate } from './staff-kit-practice-input.ts';

const ART = [
  ['#1f3a5f', '#ffffff', '#b9c8dc'],
  ['#f2c94c', '#2b2200', '#6b5a1a'],
  ['#2f6f4e', '#ffffff', '#bfe0cf'],
  ['#7a2e4a', '#ffffff', '#e3c1cf'],
  ['#e8e8ee', '#14141a', '#5a5a66'],
  ['#d9552b', '#ffffff', '#fbd5c8'],
] as const;
const art = (i: number, logo: string): PracticeTemplate['art'] => {
  const [bg, fg, label] = ART[i % ART.length] ?? ART[0];
  return {
    bg,
    fg,
    label,
    logo,
    fields: [
      { label: 'Member', value: 'Taylor Practice' },
      { label: 'Plan', value: logo },
      { label: 'Valid to', value: 'Dec 31' },
    ],
  };
};

const TEMPLATES: PracticeTemplate[] = [
  {
    id: 't1',
    name: 'Member',
    art: art(0, 'Member'),
    forms: ['wallet', 'page', 'card', 'paper'],
    paperSize: 'letter',
  },
  {
    id: 't2',
    name: 'Day pass',
    art: art(1, 'Day pass'),
    forms: ['wallet', 'page', 'card'],
    paperSize: null,
  },
  { id: 't3', name: 'Guest', art: art(2, 'Guest'), forms: ['wallet', 'page'], paperSize: null },
  {
    id: 't4',
    name: 'Trial',
    art: art(3, 'Trial'),
    forms: ['wallet', 'card', 'paper'],
    paperSize: 'half',
  },
  {
    id: 't5',
    name: 'Staff',
    art: art(4, 'Staff'),
    forms: ['wallet', 'page', 'card'],
    paperSize: null,
  },
  {
    id: 't6',
    name: 'Class pack',
    art: art(5, 'Class pack'),
    forms: ['wallet', 'page', 'card', 'paper'],
    paperSize: 'a5',
  },
];

/** A long org name that ends on a word, so the head's word break shows. */
export const MAX_ORG = 'Northwind Westbrook Harbourside Community Wellness and Recreation Centre';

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
      meta: {
        ...door.meta,
        printed: `${door.meta.printed} PST`,
        ...(load === 'max' ? { orgName: MAX_ORG } : {}),
      },
      modules:
        load === 'min' || door.modules.includes('approval')
          ? door.modules
          : [...door.modules, 'approval'],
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

/** The 'max' pack with every module on, BadgeIn as the Greenlight mode and every code kind accepted. */
export function practiceInputAll(paper: PracticeInput['paper'] = 'letter'): PracticeInput {
  const base = practiceInput('max', paper);
  const { modules, codes, greenlight } = doorInput('all');
  return { ...base, door: { ...base.door, modules, codes, greenlight } };
}
