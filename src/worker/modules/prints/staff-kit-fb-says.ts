import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { OPERATOR_COPY } from '../../../shared/copy/scan-operator.ts';
import { GUEST_SENTENCES, RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import {
  RULE,
  type RuleRow,
  type VerdictRef,
  verdict,
} from '../../../shared/staff-training/rule.ts';
import { disc } from './staff-kit-draw-fb.ts';
import {
  buddyFit,
  columns,
  groupUnit,
  personaOf,
  tagUnit,
  type Unit,
} from './staff-kit-fb-cols.ts';
import { greenlit } from './staff-kit-fb-greenlight.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { PACK_COPY, verdictWords } from './staff-kit-practice-copy.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { redDoLine } from './staff-kit-practice-do.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { pillRow } from './staff-kit-practice-meet-ui.ts';
import { fillWith, heading } from './staff-kit-practice-parts.ts';
import { chip, TABLE_COPY } from './staff-kit-practice-table.ts';
import { type SayVerdict, sayVerdicts } from './staff-kit-practice-verdicts.ts';
import { tagBox, tagFit } from './staff-kit-tag.ts';
import { typeStyle } from './staff-kit-tokens.ts';
import { PRINT_WAIVABLE } from './staff-kit-waivable.ts';

/** Words this page prints beside the app's own verdict lines. */
const SAYS_COPY = {
  operator: 'On the Operator',
  operatorLine: 'Yellow and red land in {problems} · {needs}.',
  with: 'with',
  anatomy: 'Read a verdict, top to bottom',
  parts: [
    { head: 'Shape', body: 'Octagon, triangle, circle, dashed square. Same in any light.' },
    { head: 'Headline', body: 'What happened.' },
    { head: 'Second line', body: 'Why, and what to do next.' },
  ],
  managerHead: 'Greenlight, in person. Nothing else.',
  twoLines: 'Two lines look alike? Read the second.',
} as const;

export const isWaivable = (v: SayVerdict): boolean =>
  'reason' in v.ref && PRINT_WAIVABLE.has(v.ref.reason);

const GREEN: VerdictRef[] = [
  { tone: 'green', word: 'checkedIn' },
  { tone: 'green', word: 'checkedOut' },
];

/** The verdicts of one colour this door can give. */
export function verdictsOf(_f: Flow, input: PracticeInput, tone: VerdictRef['tone']): SayVerdict[] {
  const template = input.templates[0]?.name ?? 'Pass';
  if (tone !== 'green') return sayVerdicts(tone, input.door.modules, template, input.door.offline);
  return GREEN.filter(
    (v) => 'word' in v && (v.word === 'checkedIn' || input.door.modules.includes('ins_outs')),
  ).map((ref) => ({ ref, words: verdictWords(ref, { template }) }));
}

const rowOf = (tone: VerdictRef['tone']): RuleRow => {
  const r = RULE.find((x) => x.tone === tone);
  if (!r) throw new Error(`no rule row for ${tone}`);
  return r;
};

/** What the scanner will say: every verdict this door can give, in four colour groups over two columns. */
export function sayPage(f: Flow, input: PracticeInput): void {
  f.start(PACK_COPY.say_, true, MEET_COPY.part.real);
  chip(f, TABLE_COPY.read);
  const units: Unit[] = [];
  const tags = (list: readonly SayVerdict[]) =>
    list.forEach((v) => {
      units.push(tagUnit(f, v.words, v.ref, personaOf(v.ref, input)));
    });
  for (const tone of ['green', 'yellow', 'grey'] as const) {
    const list = verdictsOf(f, input, tone);
    if (list.length === 0) continue;
    const r = rowOf(tone);
    const say = tone === 'grey' ? GUEST_SENTENCES.grey : undefined;
    units.push(groupUnit(f, r, RULE_COPY[r.id].heading, RULE_COPY[r.id].action, say));
    tags(list);
  }
  const red = verdictsOf(f, input, 'red');
  const fin = red.filter((v) => !isWaivable(v));
  const can = red.filter(isWaivable);
  const r = rowOf('red');
  const redWord = RULE_COPY[r.id].heading.split(' · ')[0];
  if (fin.length) {
    const u = groupUnit(
      f,
      r,
      `${redWord} · ${PACK_COPY.final}`,
      redDoLine(false),
      GUEST_SENTENCES.red,
    );
    units.push({ ...u, col: true });
    tags(fin);
  }
  if (can.length) {
    units.push(
      groupUnit(f, r, `${redWord} · ${greenlit(PACK_COPY.managerCan)}`, SAYS_COPY.managerHead),
    );
    tags(can);
  }
  columns(f, units);
  f.y += 2;
  if (input.door.setup.roles.includes('desk')) operatorBlock(f);
  anatomy(f, red[0] ?? fin[0]);
  buddyFit(f, 'ready', SAYS_COPY.twoLines);
}

/** Yellow and red reach the Operator's Problems tab: let in with a reason, or mark it Seen. */
function operatorBlock(f: Flow): void {
  const st = typeStyle('body', f.meta.size);
  f.need(30);
  heading(f, SAYS_COPY.operator);
  const needs = fillWith(OPERATOR_COPY.problems.needs, { n: '3' });
  f.y +=
    f.page.para(
      SAYS_COPY.operatorLine
        .replace('{problems}', OPERATOR_COPY.tabs.problems)
        .replace('{needs}', needs),
      f.g.x,
      f.y,
      f.g.w,
      st,
    ) + 1;
  pillRow(f, [
    `${PACK_COPY.yellow}: ${SCAN_COPY.actions.letIn} · ${SCAN_COPY.overrideWhy}`,
    ...Object.values(SCAN_COPY.overrideNotes),
    `${RULE_COPY.no.heading.split(' · ')[0]}: ${OPERATOR_COPY.problems.seen}`,
  ]);
}

/** One verdict drawn large, its three parts numbered: shape, headline, second line. */
function anatomy(f: Flow, v: SayVerdict | undefined): void {
  const ex = v ?? { ref: verdict('voided'), words: verdictWords(verdict('voided')) };
  const tw = f.g.w * 0.55;
  const th = tagFit(f.page, ex.words, tw, 'large');
  const need = th + 30;
  if (f.y + need > contentBottom(f.g) - 18) return;
  heading(f, SAYS_COPY.anatomy);
  const acc = ruleColor(f.meta);
  const y0 = f.y + 4;
  tagBox(f.page, { ...ex.words, tone: ex.ref.tone }, f.g.x, y0, tw, 'large');
  disc(f.page, f.g.x + 2, y0 - 3, '1', acc);
  disc(f.page, f.g.x + 22, y0 - 3, '2', acc);
  disc(f.page, f.g.x + 22, y0 + th - 1.4, '3', acc);
  const x = f.g.x + tw + 10;
  const w = f.g.w - tw - 10;
  let y = y0 - 2;
  const hs = { ...typeStyle('body', f.meta.size), font: 'semibold' as const };
  const cs = typeStyle('caption', f.meta.size);
  SAYS_COPY.parts.forEach((p, i) => {
    disc(f.page, x, y, String(i + 1), acc);
    const hh = f.page.para(p.head, x + 6, y, w - 6, hs);
    y += hh + f.page.para(p.body, x + 6, y + hh, w - 6, cs) + 1.6;
  });
  f.y = Math.max(y, y0 + th + 6) + 2;
}
