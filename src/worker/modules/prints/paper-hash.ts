import { blockListsOf } from '../../../passkit/template/paper-blocks.ts';
import type { PaperTicket } from './paper.ts';
import { canonical } from './pdf-cache.ts';

/** Bump only when the hashed set below changes meaning: a bump marks every active print stale, so keep it rare. */
export const PAPER_HASH_V = 1;

/**
 * sha256 of the pass-derived values a ticket shows. `bring` is left out: it is template copy, not a pass
 * value. Not the design, kind, ink, colours, noun, kicker or any copy: a deploy that changes how paper looks or reads must not mark printed tickets stale.
 * Not the code, print number or time either. "Current" therefore means re-drawn from these values, not that
 * the paper on hand is new.
 */
export async function paperHash(ticket: PaperTicket): Promise<string> {
  const c = ticket.content;
  // Fixed back text is copy, like `bring`; only blocks built from pass values are hashed.
  const derived = (c.back ?? [])
    .filter((b) => b.derived)
    .map((b) => ({ title: b.title, lines: b.lines }));
  // The org's own words (`text:` bindings) are copy, not pass values: they stay out.
  const bound = Object.fromEntries(
    Object.entries(c.bound ?? {}).filter(([key]) => !key.startsWith('text:')),
  );
  // The saved block definitions, not their evaluated text: an edit makes a print stale like any design edit.
  const blocks = Object.fromEntries(
    Object.entries(blockListsOf(ticket.design)).filter(([, list]) => list && list.length > 0),
  );
  const values = {
    title: c.title,
    start: c.start,
    end: c.end,
    doors: c.doors,
    validFrom: c.validFrom,
    validUntil: c.validUntil,
    zone: c.zone,
    venue: c.venue,
    address: c.address,
    room: c.room,
    directions: c.directions,
    holder: c.holder,
    type: c.type,
    seat: c.seat,
    facts: c.facts.map((f) => f.text),
    items: c.items,
    hero: c.hero,
    terms: c.terms,
    extras: c.extras,
    // From the pass's contact, phone, support and site fields.
    help: c.help,
    brand: c.brand,
    // Only when present, so a ticket without a design's bindings keeps the hash it had. Keyed by
    // binding, not slot: a design switch with the same bindings changes nothing.
    ...(Object.keys(bound).length ? { bound } : {}),
    ...(derived.length ? { back: derived } : {}),
    ...(Object.keys(blocks).length ? { blocks } : {}),
    ...(c.fieldLabels ? { fieldLabels: c.fieldLabels } : {}),
  };
  const data = new TextEncoder().encode(`v${PAPER_HASH_V}:${canonical(values)}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}
