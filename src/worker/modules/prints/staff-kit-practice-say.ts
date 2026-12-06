import { SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import { GUEST_SENTENCES, RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import type { PersonaId } from '../../../shared/staff-training/personas.ts';
import {
  type ReasonKey,
  RULE,
  type VerdictRef,
  verdict,
} from '../../../shared/staff-training/rule.ts';
import { ACCESS_WAIVABLE } from '../scan/access.ts';
import { fillExample, PACK_COPY, SOUND, verdictWords } from './staff-kit-practice-copy.ts';
import { anyWaivable, redDoLine } from './staff-kit-practice-do.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import { codeDrawing } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { personaLabel } from './staff-kit-practice-rounds.ts';
import { row } from './staff-kit-practice-row.ts';
import { type SayVerdict, sayVerdicts } from './staff-kit-practice-verdicts.ts';
import { tagBox, tagHeight } from './staff-kit-tag.ts';
import { typeStyle } from './staff-kit-tokens.ts';

/** A refusal a manager may let through, per the access rules. */
const isWaivable = (v: SayVerdict) => 'reason' in v.ref && ACCESS_WAIVABLE.has(v.ref.reason);

const GREEN: Extract<VerdictRef, { tone: 'green' }>[] = [
  { tone: 'green', word: 'checkedIn' },
  { tone: 'green', word: 'checkedOut' },
];

/** What the scanner will say: every verdict in four groups, with a code for the ones a practice pass gives. */
export function sayPages(f: Flow, input: PracticeInput): void {
  f.start(PACK_COPY.say_);
  const template = input.templates[0]?.name ?? 'Pass';
  const cap = typeStyle('caption', f.meta.size);
  const gap = 4;
  const colW = (f.g.w - gap) / 2;
  for (const r of RULE) {
    const list: SayVerdict[] =
      r.tone === 'green'
        ? GREEN.filter(
            (v) => v.word === 'checkedIn' || input.door.modules.includes('ins_outs'),
          ).map((ref) => ({ ref, words: verdictWords(ref, { template }) }))
        : sayVerdicts(r.tone, input.door.modules, template, input.door.offline);
    if (list.length === 0) continue;
    f.need(28);
    const hs = typeStyle('heading', f.meta.size);
    f.page.text(RULE_COPY[r.id].heading, f.g.x, f.y, hs);
    f.y += f.page.pen.lineHeight(hs) + 1;
    const says =
      r.tone === 'red' ? GUEST_SENTENCES.red : r.tone === 'grey' ? GUEST_SENTENCES.grey : null;
    const line = [
      `${PACK_COPY.do}: ${r.tone === 'red' ? redDoLine(list.some(isWaivable)) : RULE_COPY[r.id].action}`,
      `${PACK_COPY.sound}: ${SOUND[r.tone]}`,
      says ? `${PACK_COPY.say}: ${says}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    f.y += f.page.para(line, f.g.x, f.y, f.g.w, cap, 3) + 2;
    const groups: [string | null, SayVerdict[]][] =
      r.tone === 'red'
        ? [
            [PACK_COPY.final, list.filter((v) => !isWaivable(v))],
            [PACK_COPY.managerCan, list.filter(isWaivable)],
          ]
        : [[null, list]];
    for (const [label, rest] of groups) {
      if (rest.length === 0) continue;
      if (label) {
        f.need(tagHeight(f.meta.size) + 8);
        f.page.text(label, f.g.x, f.y, typeStyle('heading', f.meta.size));
        f.y += f.page.pen.lineHeight(typeStyle('heading', f.meta.size)) + 1;
      }
      const h = tagHeight(f.meta.size) + 1;
      for (let i = 0; i < rest.length; i += 2) {
        f.need(h);
        rest.slice(i, i + 2).forEach((v, j) => {
          tagBox(
            f.page,
            { ...v.words, tone: v.ref.tone },
            f.g.x + j * (colW + gap),
            f.y,
            colW,
            f.meta.size,
          );
        });
        f.y += h;
      }
    }
    f.y += 1;
  }
}

const RED: { reason: ReasonKey; icon: string; persona?: PersonaId }[] = [
  { reason: 'voided', icon: 'voided', persona: 'p2' },
  { reason: 'expired', icon: 'clock', persona: 'p8' },
  { reason: 'not_accepted', icon: 'other-org-pass' },
  { reason: 'test_pass', icon: 'flask-conical' },
  { reason: 'wrong_event', icon: 'calendar-x' },
  { reason: 'not_found', icon: 'scan-line', persona: 'p4' },
];

/** Red: no entry. The six red verdicts with their pictogram and, where there is one, the code. */
export function redPage(f: Flow, input: PracticeInput): void {
  f.start(PACK_COPY.red);
  const body = typeStyle('body', f.meta.size);
  f.y +=
    f.page.para(
      `${redDoLine(anyWaivable(RED.map((r) => r.reason)))} ${PACK_COPY.say}: ${GUEST_SENTENCES.red}`,
      f.g.x,
      f.y,
      f.g.w,
      body,
      3,
    ) + 3;
  const template = input.templates[0]?.name ?? 'Pass';
  const coded = RED.filter((r) => r.persona);
  for (const r of coded) {
    const v = verdict(r.reason);
    const p = r.persona as PersonaId;
    const text = p === 'p4' ? input.codes.notFound : input.codes.byPersona[p];
    row(f, {
      title: fillExample(SCAN_REASON_COPY[r.reason as keyof typeof SCAN_REASON_COPY].headline, {
        template,
      }),
      icon: r.icon,
      tone: 'red',
      tag: verdictWords(v, { template }),
      sound: SOUND.red,
      say: GUEST_SENTENCES.red,
      codes: text ? [{ drawing: codeDrawing(text), label: personaLabel(p) }] : [],
    });
  }
  const rest = RED.filter((r) => !r.persona);
  const gap = 4;
  const colW = (f.g.w - gap) / 2;
  const h = tagHeight(f.meta.size) + 2;
  for (let i = 0; i < rest.length; i += 2) {
    f.need(h);
    rest.slice(i, i + 2).forEach((r, j) => {
      const w = verdictWords(verdict(r.reason), { template });
      tagBox(f.page, { ...w, tone: 'red' }, f.g.x + j * (colW + gap), f.y, colW, f.meta.size);
    });
    f.y += h;
  }
}
