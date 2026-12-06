import { GUEST_SENTENCES, RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import { GUIDE_SITUATION_COPY } from '../../../shared/copy/scan-practice-cards.ts';
import { MODULE_COPY } from '../../../shared/copy/scan-practice-modules.ts';
import { GUIDE_SITUATION_ICONS } from '../../../shared/staff-training/situations.ts';
import { COLORS } from './pdf-kit.ts';
import { PACK_COPY } from './staff-kit-practice-copy.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import { typeStyle } from './staff-kit-tokens.ts';

const DRILL = [
  {
    title: GUIDE_SITUATION_COPY.no_phone.title,
    body: GUIDE_SITUATION_COPY.no_phone.body,
    icon: GUIDE_SITUATION_ICONS.no_phone,
  },
  {
    title: GUIDE_SITUATION_COPY.email_no_code.title,
    body: GUIDE_SITUATION_COPY.email_no_code.body,
    icon: GUIDE_SITUATION_ICONS.email_no_code,
  },
  {
    title: GUIDE_SITUATION_COPY.wrong_person.title,
    body: GUIDE_SITUATION_COPY.wrong_person.body,
    icon: GUIDE_SITUATION_ICONS.wrong_person,
  },
  {
    title: MODULE_COPY.groups.guide?.title ?? '',
    body: MODULE_COPY.groups.guide?.body ?? '',
    icon: 'group-one-pass',
  },
  {
    title: MODULE_COPY.ins_outs.guide?.title ?? '',
    body: MODULE_COPY.ins_outs.guide?.body ?? '',
    icon: 'log-out',
  },
  {
    title: RULE_COPY.hold.heading,
    body: `${RULE_COPY.hold.action} ${GUEST_SENTENCES.grey}`,
    icon: 'verdict-hold',
  },
];

/** Situations drill: six role-plays, no codes. */
export function drillPage(f: Flow): void {
  f.start(PACK_COPY.drill);
  const body = typeStyle('body', f.meta.size);
  const head = typeStyle('action', f.meta.size);
  DRILL.forEach((d, i) => {
    f.need(22);
    f.page.rect({ x: f.g.x, y: f.y, w: 6.5, h: 6.5 }, { fill: f.meta.accent, r: 3.25 });
    f.page.text(String(i + 1), f.g.x, f.y + 1, { ...head, color: COLORS.white }, 'center', 6.5);
    f.page.icon(d.icon, f.g.x + 9, f.y, 6.5, COLORS.ink);
    f.page.text(d.title, f.g.x + 18, f.y + 1, head);
    f.y += 8;
    f.y += f.page.para(d.body, f.g.x + 18, f.y, f.g.w - 18, body, 3) + 6;
  });
}
