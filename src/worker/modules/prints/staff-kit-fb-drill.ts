import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { GUIDE_SITUATION_COPY, POCKET_ROW_COPY } from '../../../shared/copy/scan-practice-cards.ts';
import { MODULE_COPY } from '../../../shared/copy/scan-practice-modules.ts';
import { type ReasonKey, verdict } from '../../../shared/staff-training/rule.ts';
import { GUIDE_SITUATION_ICONS } from '../../../shared/staff-training/situations.ts';
import { COLORS } from './pdf-kit.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { miniTag } from './staff-kit-draw-fb.ts';
import { greenlit } from './staff-kit-fb-greenlight.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { planPages } from './staff-kit-page-plan.ts';
import { PACK_COPY, verdictWords } from './staff-kit-practice-copy.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { chip } from './staff-kit-practice-table.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** Teaching lines for the drill: what a guest says. They are not verdict copy. */
const DRILL_COPY = {
  guest: 'Guest says',
  screen: 'Screen says',
  answer: 'Answer',
  fold: 'Fold under',
  how: 'Read the guest’s line. Wait. Then read the answer.',
  minutes: 4,
  min: 'min',
  none: '—',
  pin: 'Asked for your PIN',
  never: 'Never. Come to the device.',
  lobby: 'The Lobby sent them',
  lobbyAnswer: 'Scan their pass on your device.',
  lobbyTag: 'Lobby',
  far: 'Manager far away',
  farScene: 'A yellow, a queue',
  queue: 'Offline with a queue',
  queueScene: 'Grey, five waiting',
} as const;

interface Sit {
  title: string;
  quote: string;
  icon: string;
  reason?: ReasonKey;
  /** A Lobby screen line in place of a verdict. */
  lobby?: string;
  answer: string;
  when: boolean;
  /** A scene, not a line: printed plain in grey, without quotes. */
  scene?: boolean;
}

function situations(input: PracticeInput): Sit[] {
  const mods = new Set(input.door.modules);
  const g = GUIDE_SITUATION_COPY;
  const ic = GUIDE_SITUATION_ICONS;
  const m = (k: 'ins_outs' | 'groups' | 'screenshots') => MODULE_COPY[k].guide;
  const rows: Sit[] = [
    {
      title: g.no_phone.title,
      quote: 'My phone died.',
      icon: ic.no_phone,
      answer: g.no_phone.body,
      when: true,
    },
    {
      title: g.email_no_code.title,
      quote: 'It’s in my email.',
      icon: ic.email_no_code,
      answer: g.email_no_code.body,
      when: true,
    },
    {
      title: g.wont_scan.title,
      quote: 'It won’t scan.',
      icon: ic.wont_scan,
      answer: g.wont_scan.body,
      when: true,
    },
    {
      title: g.wrong_person.title,
      quote: 'It’s my sister’s.',
      icon: ic.wrong_person,
      answer: g.wrong_person.body,
      when: mods.has('photo_name'),
    },
    {
      title: m('ins_outs')?.title ?? '',
      quote: 'I just stepped out.',
      icon: 're-entry',
      reason: 'still_inside',
      answer: m('ins_outs')?.body ?? '',
      when: mods.has('ins_outs'),
    },
    {
      title: m('groups')?.title ?? '',
      quote: 'There are five of us.',
      icon: 'group-one-pass',
      answer: m('groups')?.body ?? '',
      when: mods.has('groups'),
    },
    {
      title: m('screenshots')?.title ?? '',
      quote: 'It’s the same code.',
      icon: 'screenshot',
      answer: m('screenshots')?.body ?? '',
      when: mods.has('screenshots'),
    },
    {
      title: g.voided.title,
      quote: 'I paid for this.',
      icon: ic.voided,
      reason: 'voided',
      answer: g.voided.body,
      when: true,
    },
    {
      title: g.wrong_door.title,
      quote: 'This is the entrance?',
      icon: ic.wrong_door,
      reason: 'not_accepted',
      answer: g.wrong_door.body,
      when: mods.has('wrong_door'),
    },
    {
      title: POCKET_ROW_COPY.full.title,
      quote: 'My friends are inside.',
      icon: 'full-room',
      reason: 'capacity_full',
      answer: POCKET_ROW_COPY.full.body,
      when: mods.has('capacity'),
    },
    {
      title: DRILL_COPY.lobby,
      quote: 'The screen said see the desk.',
      icon: 'monitor',
      lobby: CUSTOMER_COPY.refusedLine,
      answer: DRILL_COPY.lobbyAnswer,
      when: Boolean(input.lobby),
    },
    {
      title: greenlit(POCKET_ROW_COPY.needs_manager.title),
      quote: 'Can you just let me in?',
      icon: 'shield-user',
      reason: 'needs_approval',
      answer: greenlit(POCKET_ROW_COPY.needs_manager.body),
      when: mods.has('approval'),
    },
    {
      title: DRILL_COPY.far,
      quote: DRILL_COPY.farScene,
      scene: true,
      icon: 'siren',
      reason: 'needs_approval',
      answer: greenlit(POCKET_ROW_COPY.needs_manager.body),
      when: mods.has('approval'),
    },
    {
      title: DRILL_COPY.pin,
      quote: 'Just tell me your PIN.',
      icon: 'rectangle-ellipsis',
      answer: DRILL_COPY.never,
      when: mods.has('approval'),
    },
    {
      title: DRILL_COPY.queue,
      quote: DRILL_COPY.queueScene,
      scene: true,
      icon: 'cloud-off',
      reason: 'network',
      answer: KIT_PRINT_COPY.doorRows.offline.value[input.door.offline],
      when: true,
    },
  ];
  return rows.filter((r) => r.when && r.answer && r.title);
}

/** Situations drill: who, the guest's line, the screen, and the answer past a fold line. */
export function drillPage(f: Flow, input: PracticeInput): void {
  f.start(PACK_COPY.drill, true, MEET_COPY.part.wrong);
  chip(f, `${PACK_COPY.eyebrow} · ${DRILL_COPY.minutes} ${DRILL_COPY.min}`);
  const size = f.meta.size;
  const body = typeStyle('body', size);
  const bodyB = { ...body, font: 'semibold' as const };
  const act = typeStyle('action', size);
  const eye = typeStyle('eyebrow', size);
  const pen = f.page.pen;
  f.y += f.page.para(DRILL_COPY.how, f.g.x, f.y, f.g.w, act) + 2;
  const W = f.g.w;
  const tW = W * 0.25;
  const qW = W * 0.2;
  const sW = W * 0.25;
  const qx = f.g.x + tW;
  const sx = qx + qW;
  const fx = sx + sW + 2;
  const ax = fx + 3;
  const aW = f.g.x + W - ax;
  const head = (): void => {
    f.page.text(DRILL_COPY.guest, qx, f.y, eye);
    f.page.text(DRILL_COPY.screen, sx, f.y, eye);
    f.page.text(DRILL_COPY.answer, ax, f.y, eye);
    f.page.text(DRILL_COPY.fold, f.g.x + W, f.y, eye, 'right', 0);
    const lh = pen.lineHeight(eye);
    f.page.line(f.g.x, f.y + lh + 1, f.g.x + W, f.y + lh + 1, COLORS.ink, pt(1));
    f.y += lh + 1;
  };
  head();
  const scratch = f.blank();
  const cap = typeStyle('caption', size);
  const rows = situations(input);
  const quoteOf = (s: Sit) => (s.scene ? s.quote : `“${s.quote}”`);
  const quoteSt = (s: Sit) => (s.scene ? { ...cap, color: COLORS.muted } : body);
  const tag = (p: typeof f.page, s: Sit, y: number): number => {
    if (s.reason) {
      const ref = verdict(s.reason);
      return miniTag(
        p,
        verdictWords(ref, { action: 'Check in', time: '6:00 PM' }),
        ref.tone,
        { x: sx, y, w: sW - 2 },
        size,
      );
    }
    if (s.lobby) {
      const h = pen.lineHeight(eye) + pen.lineHeight(bodyB) + 2;
      p.rect({ x: sx, y, w: sW - 2, h }, { stroke: COLORS.ink, w: pt(1.25), r: 1.2 });
      p.text(DRILL_COPY.lobbyTag, sx + 2, y + 0.8, eye);
      p.text(s.lobby, sx + 2, y + 0.8 + pen.lineHeight(eye), bodyB);
      return h;
    }
    p.text(DRILL_COPY.none, sx, y + 0.4, body);
    return pen.lineHeight(body);
  };
  const inner = rows.map((s) =>
    Math.max(
      tag(scratch, s, 0),
      pen.paraHeight(s.title, tW - 15, bodyB),
      pen.paraHeight(quoteOf(s), qW - 3, quoteSt(s)),
      pen.paraHeight(s.answer, aW, bodyB),
    ),
  );
  const room = contentBottom(f.g) - f.y;
  const rest = contentBottom(f.g) - f.freshTop() - f.measure(head);
  const span = (i: number, j: number, pad: number) =>
    inner.slice(i, j).reduce((a, b) => a + b + pad, 0);
  const chunks = planPages(rows.length, (i, j) => span(i, j, 2.4), room, rest, 0);
  const firstN = (chunks[0]?.[1] ?? rows.length) - (chunks[0]?.[0] ?? 0);
  const pad = Math.max(2.4, Math.min(14, (room - span(0, firstN, 0)) / firstN));
  const breaks = new Set(chunks.slice(1).map(([i]) => i));
  rows.forEach((s, i) => {
    const h = (inner[i] ?? 0) + pad;
    if (breaks.has(i)) {
      f.next();
      head();
    }
    const top = f.y;
    const mid = (hh: number) => top + (h - hh) / 2;
    f.page.text(String(i + 1), f.g.x, mid(pen.lineHeight(cap)), {
      ...cap,
      color: ruleColor(f.meta),
    });
    f.page.icon(s.icon, f.g.x + 5, mid(5), 5, COLORS.ink);
    f.page.para(s.title, f.g.x + 12, mid(pen.paraHeight(s.title, tW - 15, bodyB)), tW - 15, bodyB);
    const q = quoteOf(s);
    f.page.para(q, qx, mid(pen.paraHeight(q, qW - 3, quoteSt(s))), qW - 3, quoteSt(s));
    tag(f.page, s, mid(tag(scratch, s, 0)));
    f.page.para(s.answer, ax, mid(pen.paraHeight(s.answer, aW, bodyB)), aW, bodyB);
    f.page.line(fx, top, fx, top + h, COLORS.ink, pt(0.75), [pt(2), pt(1.5)]);
    f.page.line(f.g.x, top + h, f.g.x + W, top + h, COLORS.hair, pt(0.5));
    f.y = top + h;
  });
}
