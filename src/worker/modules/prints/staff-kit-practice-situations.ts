import { GUIDE_SITUATION_COPY, POCKET_ROW_COPY } from '../../../shared/copy/scan-practice-cards.ts';
import { MODULE_COPY } from '../../../shared/copy/scan-practice-modules.ts';
import type { ReasonKey } from '../../../shared/staff-training/rule.ts';
import { verdict } from '../../../shared/staff-training/rule.ts';
import { GUIDE_SITUATION_ICONS } from '../../../shared/staff-training/situations.ts';
import { COLORS } from './pdf-kit.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { PACK_COPY, type TagWords, verdictWords } from './staff-kit-practice-copy.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { chip } from './staff-kit-practice-table.ts';
import { tagBox, tagHeight } from './staff-kit-tag.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** Teaching lines for the drill: what a guest says. They are not verdict copy. */
const DRILL_COPY = {
  guest: 'Guest says',
  screen: 'Screen says',
  answer: 'You say',
  how: 'Read the guest line. Wait. Then read the answer.',
  minutes: 4,
  min: 'min',
  none: 'No screen',
} as const;

interface Sit {
  quote: string;
  icon: string;
  reason?: ReasonKey;
  answer: string;
  when: boolean;
}

function situations(input: PracticeInput): Sit[] {
  const mods = new Set(input.door.modules);
  const g = GUIDE_SITUATION_COPY;
  const p = POCKET_ROW_COPY;
  const ic = GUIDE_SITUATION_ICONS;
  const guide = (m: 'ins_outs' | 'groups') => MODULE_COPY[m].guide?.body ?? '';
  const rows: Sit[] = [
    { quote: 'My phone died.', icon: ic.no_phone, answer: g.no_phone.body, when: true },
    {
      quote: "It's in my email.",
      icon: ic.email_no_code,
      answer: g.email_no_code.body,
      when: true,
    },
    {
      quote: 'I paid for this.',
      icon: ic.voided,
      reason: 'voided',
      answer: g.voided.body,
      when: true,
    },
    {
      quote: "It's my sister's.",
      icon: ic.wrong_person,
      answer: g.wrong_person.body,
      when: mods.has('photo_name'),
    },
    {
      quote: 'I just stepped out.',
      icon: 're-entry',
      reason: 'still_inside',
      answer: guide('ins_outs'),
      when: mods.has('ins_outs'),
    },
    {
      quote: 'There are five of us.',
      icon: 'group-one-pass',
      answer: guide('groups'),
      when: mods.has('groups'),
    },
    {
      quote: "It's the same code.",
      icon: 'screenshot',
      answer: MODULE_COPY.screenshots.guide?.body ?? '',
      when: mods.has('screenshots'),
    },
    {
      quote: 'This is the entrance?',
      icon: ic.wrong_door,
      reason: 'not_accepted',
      answer: g.wrong_door.body,
      when: mods.has('wrong_door'),
    },
    {
      quote: 'My friends are inside.',
      icon: 'full-room',
      reason: 'capacity_full',
      answer: p.full.body,
      when: mods.has('capacity'),
    },
    {
      quote: 'Is the Wi-Fi down?',
      icon: 'cloud-off',
      answer: KIT_PRINT_COPY.doorRows.offline.value[input.door.offline],
      when: true,
    },
    {
      quote: 'Just tell me your PIN.',
      icon: 'shield-user',
      reason: 'needs_approval',
      answer: p.needs_manager.body,
      when: mods.has('approval'),
    },
  ];
  return rows.filter((r) => r.when && r.answer);
}

/** Situations drill: the guest's line, the screen, the answer under a fold. */
export function drillPage(f: Flow, input: PracticeInput): void {
  f.start(PACK_COPY.drill);
  chip(f, `${PACK_COPY.eyebrow} · ${DRILL_COPY.minutes} ${DRILL_COPY.min}`);
  const body = typeStyle('body', f.meta.size);
  const act = typeStyle('action', f.meta.size);
  const cap = typeStyle('caption', f.meta.size);
  const eye = typeStyle('eyebrow');
  const pen = f.page.pen;
  f.y += f.page.para(DRILL_COPY.how, f.g.x, f.y, f.g.w, body, 2) + 2;
  const qW = 52;
  const sW = 62;
  const sx = f.g.x + qW + 3;
  const ax = sx + sW + 3;
  const aW = f.g.x + f.g.w - ax;
  const head = (): void => {
    f.page.text(DRILL_COPY.guest, f.g.x, f.y, eye);
    f.page.text(DRILL_COPY.screen, sx, f.y, eye);
    f.page.text(DRILL_COPY.answer, ax, f.y, eye);
    const lh = pen.lineHeight(eye);
    f.page.line(f.g.x, f.y + lh + 1, f.g.x + f.g.w, f.y + lh + 1, ruleColor(f.meta), pt(1));
    f.y += lh + 3;
  };
  head();
  situations(input).forEach((s, i) => {
    const words: TagWords | null = s.reason ? verdictWords(verdict(s.reason)) : null;
    const th = tagHeight(f.meta.size);
    const h =
      Math.max(
        th,
        7 + pen.paraHeight(s.quote, qW - 9, act, 3),
        pen.paraHeight(s.answer, aW, body, 6),
      ) + 4;
    if (f.y + h > contentBottom(f.g)) {
      f.next();
      head();
    }
    const top = f.y;
    f.page.rect({ x: f.g.x, y: top, w: 6.5, h: 6.5 }, { fill: f.meta.accent, r: 3.25 });
    f.page.text(
      String(i + 1),
      f.g.x,
      top + (6.5 - pen.lineHeight(act)) / 2,
      { ...act, color: COLORS.white },
      'center',
      6.5,
    );
    f.page.icon(s.icon, f.g.x + 8, top + 1, 4.5, COLORS.ink);
    f.page.para(s.quote, f.g.x + 14, top, qW - 14, act, 3);
    if (words && s.reason)
      tagBox(f.page, { ...words, tone: verdict(s.reason).tone }, sx, top, sW, f.meta.size);
    else f.page.text(DRILL_COPY.none, sx, top + 1, cap);
    f.page.para(s.answer, ax, top, aW, body, 6);
    f.page.line(f.g.x, top + h - 1.5, f.g.x + f.g.w, top + h - 1.5, COLORS.hair, pt(0.5));
    f.y = top + h;
  });
}
