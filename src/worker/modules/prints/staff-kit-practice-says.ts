import { SCAN_COPY, SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import { OPERATOR_COPY } from '../../../shared/copy/scan-operator.ts';
import { GUEST_SENTENCES, RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import type { PersonaId } from '../../../shared/staff-training/personas.ts';
import {
  type ReasonKey,
  RULE,
  type RuleRow,
  type VerdictRef,
  verdict,
} from '../../../shared/staff-training/rule.ts';
import { ACCESS_WAIVABLE } from '../scan/access.ts';
import { fillExample, PACK_COPY, SOUND, verdictWords } from './staff-kit-practice-copy.ts';
import { anyWaivable, redDoLine } from './staff-kit-practice-do.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import { codeDrawing } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { pillRow } from './staff-kit-practice-meet-ui.ts';
import { buddyNote, fillWith, items } from './staff-kit-practice-parts.ts';
import { personaLabel } from './staff-kit-practice-rounds.ts';
import { row } from './staff-kit-practice-row.ts';
import { type SayVerdict, sayVerdicts } from './staff-kit-practice-verdicts.ts';
import { tagBox, tagFit, tagHeight, verdictShape } from './staff-kit-tag.ts';
import { pt, typeStyle, VERDICT_COLORS } from './staff-kit-tokens.ts';

/** A refusal a manager may let through, per the access rules. */
const isWaivable = (v: SayVerdict) => 'reason' in v.ref && ACCESS_WAIVABLE.has(v.ref.reason);

const GREEN: Extract<VerdictRef, { tone: 'green' }>[] = [
  { tone: 'green', word: 'checkedIn' },
  { tone: 'green', word: 'checkedOut' },
];

const WORDS = { operator: 'On the Operator' } as const;
const GAP = 4;

/** A colour group's head: the shape and the rule's heading, the tone's sound at the right, the colour rule under it. */
function groupHead(f: Flow, r: RuleRow, say: string | null, doLine: string): void {
  const size = f.meta.size;
  const hs = typeStyle('heading', size);
  const cap = typeStyle('caption', size);
  const body = { ...typeStyle('body', size), font: 'semibold' as const };
  const s = 6;
  verdictShape(f.page, r.shape, r.tone, f.g.x, f.y, s);
  f.page.text(
    RULE_COPY[r.id].heading,
    f.g.x + s + 2,
    f.y + (s - f.page.pen.lineHeight(hs)) / 2,
    hs,
  );
  f.page.text(
    `${PACK_COPY.sound}: ${SOUND[r.tone]}`,
    f.g.x + f.g.w,
    f.y + (s - f.page.pen.lineHeight(cap)) / 2,
    cap,
    'right',
    0,
  );
  f.y += s + 1;
  f.page.line(f.g.x, f.y, f.g.x + f.g.w, f.y, VERDICT_COLORS[r.tone], pt(2));
  f.y += 2;
  f.y += f.page.para(`${PACK_COPY.do}: ${doLine}`, f.g.x, f.y, f.g.w, body, 3) + 0.5;
  if (say) f.y += f.page.para(`${PACK_COPY.say}: ${say}`, f.g.x, f.y, f.g.w, cap, 2) + 0.5;
  f.y += 1.5;
}

/** Tags two to a row; a tag grows with its words, which are never cut. */
function tagGrid(f: Flow, list: readonly SayVerdict[]): void {
  const colW = (f.g.w - GAP) / 2;
  for (let i = 0; i < list.length; i += 2) {
    const pair = list.slice(i, i + 2);
    const h = Math.max(...pair.map((v) => tagFit(f.page, v.words, colW, f.meta.size))) + 1.5;
    f.need(h);
    for (const [j, v] of pair.entries())
      tagBox(
        f.page,
        { ...v.words, tone: v.ref.tone },
        f.g.x + j * (colW + GAP),
        f.y,
        colW,
        f.meta.size,
      );
    f.y += h;
  }
}

/** What the scanner will say: every verdict this door can give, in four colour groups. */
export function sayPage(f: Flow, input: PracticeInput): void {
  f.start(PACK_COPY.say_);
  const template = input.templates[0]?.name ?? 'Pass';
  for (const r of RULE) {
    const list: SayVerdict[] =
      r.tone === 'green'
        ? GREEN.filter(
            (v) => v.word === 'checkedIn' || input.door.modules.includes('ins_outs'),
          ).map((ref) => ({ ref, words: verdictWords(ref, { template }) }))
        : sayVerdicts(r.tone, input.door.modules, template, input.door.offline);
    if (list.length === 0) continue;
    f.need(tagHeight(f.meta.size) + 24);
    const say =
      r.tone === 'red' ? GUEST_SENTENCES.red : r.tone === 'grey' ? GUEST_SENTENCES.grey : null;
    const doLine = r.tone === 'red' ? redDoLine(list.some(isWaivable)) : RULE_COPY[r.id].action;
    groupHead(f, r, say, doLine);
    if (r.tone === 'red') {
      const cap = typeStyle('action', f.meta.size);
      for (const [label, rest] of [
        [PACK_COPY.final, list.filter((v) => !isWaivable(v))],
        [PACK_COPY.managerCan, list.filter(isWaivable)],
      ] as const) {
        if (rest.length === 0) continue;
        f.need(tagHeight(f.meta.size) + 8);
        f.page.text(label, f.g.x, f.y, cap);
        f.y += f.page.pen.lineHeight(cap) + 1;
        tagGrid(f, rest);
      }
    } else tagGrid(f, list);
    f.y += 2;
  }
  if (input.door.setup.roles.includes('desk')) operatorBlock(f);
  buddyNote(f, 'ready', 'Two lines look alike? Read the second.');
}

/** Yellow and red reach the Operator's Problems tab; the desk lets in with a reason, or marks it Seen. */
function operatorBlock(f: Flow): void {
  const n = '3';
  const needs = fillWith(OPERATOR_COPY.problems.needs, { n });
  f.need(34);
  f.page.text(WORDS.operator, f.g.x, f.y, typeStyle('heading', f.meta.size));
  f.y += f.page.pen.lineHeight(typeStyle('heading', f.meta.size)) + 1;
  items(
    f,
    [
      { lead: 'Yellow:', text: `${SCAN_COPY.actions.letIn} · ${SCAN_COPY.overrideWhy}` },
      { lead: 'Red:', text: OPERATOR_COPY.problems.seen },
    ],
    'dot',
  );
  pillRow(f, [
    `${OPERATOR_COPY.tabs.problems} · ${needs}`,
    ...Object.values(SCAN_COPY.overrideNotes),
  ]);
}

const RED: { reason: ReasonKey; icon: string; persona?: PersonaId }[] = [
  { reason: 'voided', icon: 'voided', persona: 'p2' },
  { reason: 'expired', icon: 'clock', persona: 'p8' },
  { reason: 'not_found', icon: 'scan-line', persona: 'p4' },
  { reason: 'not_accepted', icon: 'other-org-pass' },
  { reason: 'test_pass', icon: 'flask-conical' },
  { reason: 'wrong_event', icon: 'calendar-x' },
];

/** Red: no entry. Coded rows for what a practice pass gives, tags for the rest, then this door's extra reds. */
export function redPage(f: Flow, input: PracticeInput): void {
  f.start(PACK_COPY.red);
  const template = input.templates[0]?.name ?? 'Pass';
  const body = { ...typeStyle('body', f.meta.size), font: 'semibold' as const };
  const lead = `${redDoLine(anyWaivable(RED.map((r) => r.reason)))} ${PACK_COPY.say}: ${GUEST_SENTENCES.red}`;
  f.y += f.page.para(lead, f.g.x, f.y, f.g.w, body, 3) + 3;
  for (const r of RED.filter((x) => x.persona)) {
    const p = r.persona as PersonaId;
    const text = p === 'p4' ? input.codes.notFound : input.codes.byPersona[p];
    row(f, {
      title: fillExample(SCAN_REASON_COPY[r.reason as keyof typeof SCAN_REASON_COPY].headline, {
        template,
      }),
      icon: r.icon,
      tone: 'red',
      tag: verdictWords(verdict(r.reason), { template }),
      sound: SOUND.red,
      say: GUEST_SENTENCES.red,
      codes: text ? [{ drawing: codeDrawing(text), label: personaLabel(p) }] : [],
    });
  }
  const shown = new Set<string>(RED.map((r) => r.reason));
  const extra = sayVerdicts('red', input.door.modules, template, input.door.offline).filter(
    (v) => !('reason' in v.ref) || !shown.has(v.ref.reason),
  );
  const rest: SayVerdict[] = [
    ...RED.filter((r) => !r.persona).map((r) => {
      const ref = verdict(r.reason);
      return { ref, words: verdictWords(ref, { template }) };
    }),
    ...extra,
  ];
  tagGrid(f, rest);
  buddyNote(f, 'ready', 'Kind words, same answer.');
}
