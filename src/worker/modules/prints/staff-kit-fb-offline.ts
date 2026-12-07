import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { SCAN_HANDHELD_COPY } from '../../../shared/copy/scan-handheld.ts';
import { OPERATOR_COPY } from '../../../shared/copy/scan-operator.ts';
import { GUEST_SENTENCES } from '../../../shared/copy/scan-practice.ts';
import { SCAN_TAG_COPY } from '../../../shared/copy/scan-tags.ts';
import type { OfflineMode } from '../../../shared/scan-offline.ts';
import { type ReasonKey, verdict } from '../../../shared/staff-training/rule.ts';
import { COLORS } from './pdf-kit.ts';
import { type Box, miniTag, tablet } from './staff-kit-draw-fb.ts';
import { buddyFit } from './staff-kit-fb-cols.ts';
import { phoneRow, type Screen, scanScreen } from './staff-kit-fb-screens.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
import { PACK_COPY, verdictWords } from './staff-kit-practice-copy.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { fillWith, heading, items } from './staff-kit-practice-parts.ts';
import { chip, TABLE_COPY } from './staff-kit-practice-table.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const H = SCAN_HANDHELD_COPY;
/** Words this page prints beside the app's own screen copy. */
export const OFFLINE_COPY = {
  title: 'Offline',
  see: 'You’ll see',
  door: 'This door',
  others: 'Other doors do this',
  needs: 'Needs a connection',
  back: 'Back online',
  scanner: 'Scanner',
  scannerLine: 'A strip on top. Grey on every scan.',
  slow: 'Slow line',
  slowLine: 'Same rule: grey.',
  operator: 'Operator',
  operatorLine: 'Scans wait, then sync.',
  mode: { stop: 'Stop', decide: 'Staff decide', list: 'Offline list' },
  lines: {
    stop: 'Nobody goes in on grey. Hold them. Scan again when it’s back.',
    decide: 'Check the name and the photo, then tap. It saves the entry for later.',
    list: 'Listed passes are saved. Others read Not found. Nobody else goes in.',
  },
  dontScan: 'Don’t scan them again. Check Recent.',
  desk: '(Desk)',
} as const;

const MODE_REASONS: Record<OfflineMode, ReasonKey[]> = {
  stop: ['network', 'timeout'],
  decide: ['offline_decide'],
  list: ['saved_offline', 'not_listed'],
};

const vars = { action: 'Let in', time: '5:00 AM' };
const greyTag = (r: ReasonKey) => ({
  words: verdictWords(verdict(r), vars),
  tone: 'grey' as const,
});

/** The grey strip at the top of a screen; returns its height. */
function strip(page: KitPage, s: Box, text: string): number {
  const st = { ...typeStyle('caption'), font: 'semibold' as const };
  const h = page.pen.paraHeight(text, s.w - 4, st) + 1.4;
  page.rect(
    { x: s.x + 1, y: s.y + 0.5, w: s.w - 2, h },
    { stroke: COLORS.ink, w: pt(0.75), r: 1, dash: [pt(2), pt(1.5)] },
  );
  page.para(text, s.x + 2, s.y + 1.2, s.w - 4, st);
  return h + 1.5;
}

const offlineScreen =
  (r: ReasonKey): Screen =>
  (page, s, accent) => {
    const top = strip(page, s, SCAN_COPY.offline.strip);
    scanScreen(greyTag(r))(page, { ...s, y: s.y + top, h: s.h - top }, accent);
  };

/** A mode in a box: its name, its grey tags and what staff do. */
function modeBox(
  f: Flow,
  p: KitPage,
  x: number,
  y: number,
  w: number,
  mode: OfflineMode,
  ours: boolean,
  minH = 0,
): number {
  const acc = ruleColor(f.meta);
  const size = f.meta.size;
  let cy = y + 3;
  if (ours) {
    p.text(OFFLINE_COPY.door, x + 3, cy, { ...typeStyle('eyebrow', size), color: acc });
    cy += p.pen.lineHeight(typeStyle('eyebrow', size));
  }
  const hs = { ...typeStyle('body', size), font: 'semibold' as const };
  p.text(OFFLINE_COPY.mode[mode], x + 3, cy, hs);
  cy += p.pen.lineHeight(hs) + 1;
  for (const r of MODE_REASONS[mode]) {
    const t = greyTag(r);
    cy += miniTag(p, t.words, t.tone, { x: x + 3, y: cy, w: (w - 6) * 0.8 }, size) + 1.2;
  }
  cy += p.para(OFFLINE_COPY.lines[mode], x + 3, cy + 0.6, w - 6, typeStyle('body', size)) + 3.6;
  const h = Math.max(minH, cy - y);
  p.rect({ x, y, w, h }, { stroke: ours ? acc : COLORS.ink, w: pt(ours ? 1.75 : 1), r: 2 });
  return h;
}

/** Offline: the screens, this door's rule beside the other two, what needs a connection, and back online. */
export function offlinePage(f: Flow, input: PracticeInput): void {
  const mode = input.door.offline;
  const roles = input.door.setup.roles;
  const acc = ruleColor(f.meta);
  f.start(OFFLINE_COPY.title, true, MEET_COPY.part.wrong);
  chip(f, TABLE_COPY.read);
  heading(f, OFFLINE_COPY.see);
  const desk = roles.includes('desk');
  const phW = 44;
  const rowH = 54;
  f.need(rowH + 16);
  const y0 = f.y;
  const phones = [
    {
      screen: offlineScreen('network'),
      head: OFFLINE_COPY.scanner,
      body: OFFLINE_COPY.scannerLine,
    },
    { screen: offlineScreen('timeout'), head: OFFLINE_COPY.slow, body: OFFLINE_COPY.slowLine },
  ];
  const pw = desk ? f.g.w * 0.55 : f.g.w;
  let used = phoneRow(f.page, f.g.x, y0, pw, acc, phones, {
    maxW: phW,
    h: rowH,
    gap: desk ? 14 : 30,
    arrows: false,
  });
  if (desk) {
    const tx = f.g.x + pw + 8;
    const tw = f.g.w - pw - 8;
    const th = Math.min(rowH, tw * 0.66);
    const s = tablet(f.page, { x: tx, y: y0, w: tw, h: th });
    let sy =
      s.y +
      strip(
        f.page,
        { ...s, w: s.w * 0.7, x: s.x + s.w * 0.15 },
        OPERATOR_COPY.top.saved.replace('{n}', '3'),
      ) +
      2;
    sy += f.page.para(SCAN_COPY.lookup.offline, s.x + 2, sy, s.w - 4, {
      ...typeStyle('body', f.meta.size),
      font: 'semibold' as const,
    });
    const capB = { ...typeStyle('caption', f.meta.size), font: 'semibold' as const };
    f.page.text(OFFLINE_COPY.operator, tx, y0 + th + 2, capB);
    f.page.para(
      OFFLINE_COPY.operatorLine,
      tx,
      y0 + th + 2 + f.page.pen.lineHeight(capB),
      tw,
      typeStyle('caption', f.meta.size),
    );
    used = Math.max(used, th + 12);
  }
  f.y = y0 + used + 3;
  doorAndNeeds(f, input, mode);
  const others = (['stop', 'decide', 'list'] as const).filter((m) => m !== mode);
  heading(f, OFFLINE_COPY.others);
  const w = (f.g.w - 6) / 2;
  const scratch = f.blank();
  const oh = Math.max(...others.map((m) => modeBox(f, scratch, 0, 0, w, m, false)));
  f.need(oh + 3);
  others.forEach((m, i) => {
    modeBox(f, f.page, f.g.x + i * (w + 6), f.y, w, m, false, oh);
  });
  f.y += oh + 4;
  if (mode !== 'stop') {
    heading(f, OFFLINE_COPY.back);
    const tags = (['unconfirmed', 'still_unconfirmed'] as const).map(greyTag);
    f.need(12);
    let th = 0;
    tags.forEach((t, i) => {
      th = Math.max(
        th,
        miniTag(f.page, t.words, t.tone, { x: f.g.x + i * (w + 6), y: f.y, w }, f.meta.size),
      );
    });
    f.y += th + 2;
    items(f, [{ text: fillWith(H.queue.waiting, { n: '3' }) }, { text: OFFLINE_COPY.dontScan }]);
  }
  say(f);
  buddyFit(f, 'ready', 'Grey never means yes.');
}

/** This door's mode in an outlined box at the left, what needs a connection at the right. */
function doorAndNeeds(f: Flow, input: PracticeInput, mode: OfflineMode): void {
  const w = (f.g.w - 6) / 2;
  const scratch = f.blank();
  const bh = modeBox(f, scratch, 0, 0, w, mode, true);
  f.need(bh + 2);
  const y = f.y;
  modeBox(f, f.page, f.g.x, y, w, mode, true);
  const x = f.g.x + w + 6;
  const hs = typeStyle('heading', f.meta.size);
  f.page.text(OFFLINE_COPY.needs, x, y, hs);
  let ly = y + f.page.pen.lineHeight(hs) + 0.8;
  f.page.line(x, ly, x + w, ly, ruleColor(f.meta), pt(1.5));
  ly += 2.5;
  const list = [
    `${SCAN_COPY.lookup.offline}${input.door.setup.roles.includes('desk') ? ` ${OFFLINE_COPY.desk}` : ''}`,
    ...(input.door.modules.includes('tags') ? [SCAN_TAG_COPY.needsConnection] : []),
    ...(input.lobby ? [CUSTOMER_COPY.reconnecting] : []),
  ];
  const body = typeStyle('body', f.meta.size);
  for (const t of list) {
    f.page.rect(
      { x: x + 1, y: ly + f.page.pen.lineHeight(body) / 2 - 0.55, w: 1.1, h: 1.1 },
      { fill: ruleColor(f.meta), r: 0.55 },
    );
    ly += f.page.para(t, x + 5, ly, w - 5, body) + 1.2;
  }
  f.y = Math.max(y + bh, ly) + 4;
}

function say(f: Flow): void {
  const eb = typeStyle('eyebrow', f.meta.size);
  const q = typeStyle('action', f.meta.size);
  if (f.y + 12 > contentBottom(f.g)) return;
  f.page.text(PACK_COPY.say, f.g.x, f.y, eb);
  f.y += f.page.pen.lineHeight(eb) + 0.5;
  f.y += f.page.para(`“${GUEST_SENTENCES.grey}”`, f.g.x, f.y, f.g.w * 0.6, q) + 3;
}
