import type { AgreementAcceptanceInput } from '../../../shared/contracts/scan-agreements.ts';
import type { KioskConfig } from '../../../shared/contracts/scan-kiosk.ts';
import { strictEmail } from '../../../shared/email.ts';
import type { Step } from './reduce.ts';
import type {
  KioskEffect,
  KioskEvent,
  KioskScreen,
  KioskState,
  WalkInBody,
  WalkInDraft,
} from './types.ts';

type Walkin = Extract<KioskScreen, { s: 'walkin' }>;
type WalkInSettings = NonNullable<KioskConfig['walkIn']>;
type Field = WalkInSettings['fields'][number]['key'];

export const emptyDraft = (): WalkInDraft => ({
  details: {},
  sign: {},
  minor: { on: false, name: '' },
  idempotencyKey: null,
});

export const newWalkin = (): Walkin => ({
  s: 'walkin',
  i: 0,
  sending: false,
  draft: emptyDraft(),
  picker: null,
  failed: false,
});

const settingsOf = (s: KioskState) => s.config?.walkIn ?? null;
const texts = (w: WalkInSettings | null) => w?.agreements ?? [];

/** Details, one step per agreement, Review. */
export const lastStep = (w: WalkInSettings | null): number => texts(w).length + 1;

export const offers = (w: WalkInSettings | null, key: Field): boolean =>
  w?.fields.some((f) => f.key === key) ?? false;
export const requires = (w: WalkInSettings | null, key: Field): boolean =>
  w?.fields.some((f) => f.key === key && f.required) ?? false;

const key = (v: string) => v.trim().replace(/\s+/g, ' ').toLowerCase();
export const fullName = (d: WalkInDraft['details']): string =>
  `${(d.firstName ?? '').trim()} ${(d.lastName ?? '').trim()}`.trim();

export const detailsReady = (w: WalkInSettings | null, d: WalkInDraft, host: boolean): boolean => {
  const has = (v: string | undefined) => Boolean(v?.trim());
  if (!has(d.details.firstName) || !has(d.details.lastName)) return false;
  if (!strictEmail(d.details.email ?? '')) return false;
  if (requires(w, 'phone') && !has(d.details.phone)) return false;
  if (requires(w, 'company') && !has(d.details.company)) return false;
  return !(host && requires(w, 'visiting') && !d.hostId);
};

/** The guest signs for a minor on this text. */
export const guardianOn = (text: WalkInSettings['agreements'][number], d: WalkInDraft): boolean =>
  d.minor.on && text.minors === 'guardian';

export const agreementReady = (
  text: WalkInSettings['agreements'][number],
  d: WalkInDraft,
): boolean => {
  const sign = d.sign[text.versionId];
  if (guardianOn(text, d) && !d.minor.name.trim()) return false;
  if (text.kind === 'agreement') return sign?.agreed === true;
  return key(sign?.typedName ?? '') === key(fullName(d.details)) && key(fullName(d.details)) !== '';
};

export function stepReady(s: KioskState, w: Walkin): boolean {
  const cfg = settingsOf(s);
  const host = Boolean(s.config?.hostPicker) && offers(cfg, 'visiting');
  if (w.i === 0) return detailsReady(cfg, w.draft, host);
  const text = texts(cfg)[w.i - 1];
  return text ? agreementReady(text, w.draft) : true;
}

/** The request the draft makes: offered fields only, one acceptance per agreement. */
export function bodyOf(cfg: WalkInSettings, d: WalkInDraft, key8: string): WalkInBody {
  const t = (v: string | undefined) => (v ?? '').trim();
  const details: WalkInBody['details'] = {
    firstName: t(d.details.firstName),
    lastName: t(d.details.lastName),
    email: t(d.details.email),
    ...(offers(cfg, 'phone') && t(d.details.phone) ? { phone: t(d.details.phone) } : {}),
    ...(offers(cfg, 'company') && t(d.details.company) ? { company: t(d.details.company) } : {}),
    ...(offers(cfg, 'news') ? { news: d.details.news === true } : {}),
  };
  const name = fullName(d.details);
  const acceptances: AgreementAcceptanceInput[] = cfg.agreements.map((text) => {
    const sign = d.sign[text.versionId];
    const guardian = guardianOn(text, d);
    return {
      versionId: text.versionId,
      signerRole: guardian ? 'guardian' : 'self',
      typedName: text.kind === 'agreement' ? name : t(sign?.typedName),
      ...(guardian ? { minorName: d.minor.name.trim() } : {}),
      ...(sign?.signature ? { signature: sign.signature } : {}),
    };
  });
  return {
    details,
    acceptances,
    ...(d.hostId && offers(cfg, 'visiting') ? { hostId: d.hostId } : {}),
    idempotencyKey: key8,
  };
}

/** Each search spends the device's lookup budget and lists staff names: three letters, five tries. */
export const HOST_MIN = 3;
export const HOST_SEARCHES = 5;

const keep = (s: KioskState): Step => ({ state: s, effects: [] });
const at = (s: KioskState, screen: KioskScreen, effects: KioskEffect[] = []): Step => ({
  state: { ...s, screen },
  effects,
});
/**
 * The key outlives edits: a lost response may have landed, and a retry must never issue a second pass.
 * After a lost response the answers are locked too: an edited body under the same key is refused, and
 * the pass went to the first address. Check in retries the same request.
 */
const edited = (w: Walkin, draft: Partial<WalkInDraft>): Walkin =>
  w.failed ? w : { ...w, draft: { ...w.draft, ...draft } };

function onHost(s: KioskState, w: Walkin, op: Extract<KioskEvent, { type: 'walkInHost' }>['op']) {
  const p = w.picker;
  switch (op.is) {
    case 'open':
      return w.failed
        ? keep(s)
        : at(s, { ...w, picker: { query: '', results: null, busy: false, failed: false } });
    case 'close':
      return at(s, { ...w, picker: null });
    case 'query':
      return p && !p.busy
        ? at(s, { ...w, picker: { ...p, query: op.value, results: null, failed: false } })
        : keep(s);
    case 'search': {
      const q = p?.query.trim() ?? '';
      if (!p || p.busy || q.length < HOST_MIN || s.hostSearches >= HOST_SEARCHES || !s.net.online)
        return keep(s);
      return at(
        { ...s, hostSearches: s.hostSearches + 1 },
        { ...w, picker: { ...p, busy: true, failed: false } },
        [{ t: 'hosts', epoch: s.epoch, q }],
      );
    }
    case 'clear': {
      if (w.failed) return keep(s);
      const { hostId: _id, hostName: _name, ...rest } = w.draft;
      return at(s, {
        ...edited(w, {}),
        draft: { ...rest, idempotencyKey: w.draft.idempotencyKey },
        picker: null,
      });
    }
    case 'pick':
      return at(s, {
        ...edited(w, { hostId: op.host.id, hostName: op.host.displayName }),
        picker: null,
      });
  }
}

/** Opens the flow, or not when this kiosk offers no walk-in. */
export const walkInOpen = (s: KioskState): Step => (settingsOf(s) ? at(s, newWalkin()) : keep(s));

/** Every walk-in event. The caller has already counted it as guest input. */
export function reduceWalkin(s: KioskState, e: KioskEvent): Step {
  const w = s.screen;
  const cfg = settingsOf(s);
  if (w.s !== 'walkin' || !cfg || w.sending) return keep(s);
  switch (e.type) {
    case 'walkInEdit':
      return at(s, edited(w, { details: { ...w.draft.details, ...e.patch } }));
    case 'walkInSign': {
      const prev = w.draft.sign[e.versionId] ?? { agreed: false, typedName: '' };
      const { signature: _old, ...bare } = prev;
      const { signature, ...rest } = e.patch;
      // `signature: undefined` clears the drawing; a string replaces it; absent keeps it.
      const kept = 'signature' in e.patch ? bare : prev;
      const next = { ...kept, ...rest, ...(signature ? { signature } : {}) };
      return at(s, edited(w, { sign: { ...w.draft.sign, [e.versionId]: next } }));
    }
    case 'walkInMinor':
      return at(s, edited(w, { minor: { ...w.draft.minor, ...e.patch } }));
    case 'walkInNext':
      return w.picker || w.i >= lastStep(cfg) || !stepReady(s, w)
        ? keep(s)
        : at(s, { ...w, i: w.i + 1 });
    case 'walkInBack':
      return w.failed
        ? keep(s)
        : w.picker
          ? at(s, { ...w, picker: null })
          : w.i === 0
            ? keep(s)
            : at(s, { ...w, i: w.i - 1 });
    case 'walkInJump':
      return !w.failed && w.i === lastStep(cfg) && e.i >= 0 && e.i < lastStep(cfg)
        ? at(s, { ...w, i: e.i })
        : keep(s);
    case 'walkInHost':
      return onHost(s, w, e.op);
    case 'hostsFound': {
      if (e.epoch !== s.epoch || !w.picker || w.picker.query.trim() !== e.q) return keep(s);
      return at(s, {
        ...w,
        picker: { ...w.picker, busy: false, results: e.results ?? [], failed: e.results === null },
      });
    }
    case 'walkInGo': {
      if (w.i !== lastStep(cfg) || !s.net.online) return keep(s);
      const draft = { ...w.draft, idempotencyKey: w.draft.idempotencyKey ?? e.key };
      return at(s, { ...w, sending: true, failed: false, draft }, [
        { t: 'walkIn', epoch: s.epoch, body: bodyOf(cfg, draft, draft.idempotencyKey ?? e.key) },
      ]);
    }
    default:
      return keep(s);
  }
}
