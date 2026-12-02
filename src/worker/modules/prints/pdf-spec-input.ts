/** What the engine lays out for one print: the pass's content, the paper settings and the credentials. */
import { PRINT_MOTIFS } from '../../../generated/print-designs.ts';
import type { SlotEdit as EngineEdit } from '../../../passkit/print/layout-edits.ts';
import type { LayoutInput } from '../../../passkit/print/layout-types.ts';
import type { PassColours } from '../../../passkit/print/palette.ts';
import { printContext } from '../../../passkit/print/registry.ts';
import type { PrintDesign, PrintMotif } from '../../../passkit/print/schema.ts';
import type { PaperDesign } from '../../../passkit/template/paper.ts';
import { blockListsOf } from '../../../passkit/template/paper-blocks.ts';
import type { PaperContent } from '../../../passkit/template/paper-content.ts';
import type { BrandMark } from '../../../shared/contracts/orgs.ts';
import { passbookCredit } from '../../../shared/copy/passbook-credit.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { drawPaperCode, type SlotCodeDrawing } from '../../../web/paper/drawing.ts';
import type { ImageSource } from './pdf-images-types.ts';
import type { SceneDrawing } from './pdf-scene-code.ts';

/** The symbol alone: the engine places the quiet zone itself. */
function symbolOnly(d: SlotCodeDrawing): {
  drawing: SceneDrawing;
  modules: number;
} {
  const [vx = 0, vy = 0, , vh = 0] = d.viewBox.split(' ').map(Number);
  const pad = (d.whole - d.symbol) / 2;
  const viewBox =
    d.kind === 'qr'
      ? `${vx + pad} ${vy + pad} ${d.symbol} ${d.symbol}`
      : `${vx + pad} ${vy} ${d.symbol} ${vh}`;
  return { drawing: { viewBox, paths: d.paths }, modules: d.modules };
}

const plain = (v: unknown): string | readonly string[] | undefined =>
  typeof v === 'string' ||
  (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string'))
    ? (v as string | readonly string[])
    : undefined;

/**
 * The engine reads values by role name and field key; the content keeps them by binding key. A
 * literal or an expression an org bound to a slot is a field under its whole key (`text:Hello`), and
 * the org's back blocks are the `back` role, one block each.
 */
export function layoutContent(c: PaperContent, zone: string): LayoutInput['content'] {
  const roles: Record<string, string | readonly string[]> = {};
  const fields: Record<string, string | readonly string[]> = {};
  for (const [key, value] of Object.entries(c.bound ?? {})) {
    const v = plain(value);
    if (v === undefined) continue;
    if (key.startsWith('role:')) roles[key.slice(5)] = v;
    else if (key.startsWith('field:')) fields[key.slice(6)] = v;
    else if (key.startsWith('text:') || key.startsWith('expr:')) fields[key] = v;
  }
  const blocks = (c.back ?? []).map((b) =>
    b.title ? `${b.title}: ${b.lines.join(' ')}` : b.lines.join(' '),
  );
  if (blocks.length > 0) roles.back = blocks;
  const times: Record<string, number> = {};
  for (const role of ['start', 'end', 'doors', 'validFrom', 'validUntil'] as const) {
    const at = Date.parse(c[role] ?? '');
    if (Number.isFinite(at)) times[role] = at;
  }
  const scope = {
    holder: c.holder,
    title: c.title,
    venue: c.venue,
    address: c.address,
    room: c.room,
    type: c.type,
    seat: c.seat?.seat,
  };
  return {
    roles,
    fields,
    extras: c.extras,
    brand: c.brand,
    times,
    zone,
    scope,
  };
}

/** The org's slot edits as the engine takes them: a literal or an expression binds as a field key. */
export function editsOf(paper: PaperDesign): Map<string, EngineEdit> | undefined {
  const slots = paper.custom?.slots;
  if (!slots || slots.size === 0) return undefined;
  const out = new Map<string, EngineEdit>();
  for (const [id, e] of slots) {
    const bind =
      e.role !== undefined
        ? { role: e.role }
        : e.field !== undefined
          ? { field: e.field }
          : e.text !== undefined
            ? { field: `text:${e.text}` }
            : e.expr !== undefined
              ? { field: `expr:${e.expr}` }
              : undefined;
    out.set(id, {
      ...(e.hide ? { hide: true as const } : {}),
      ...(bind ? { bind } : {}),
      ...(e.label ? { label: e.label } : {}),
    });
  }
  return out;
}

const MOTIFS: ReadonlyMap<string, PrintMotif> = new Map(
  PRINT_MOTIFS.flatMap((m) => [m.id, ...m.aliases].map((n) => [n, m as PrintMotif] as const)),
);

/** The pass fields the credential guard needs: the playground has no pass, only samples. */
export interface SpecPass {
  scanCode: string | null;
  serial: string;
  authToken: string;
  downloadToken: string;
  webServiceUrl: string;
}

/** What the door reads beyond the scan code: barcode messages and a non-public lookup (01 4.2). */
export interface DoorSecrets {
  barcodeMessages: string[];
  lookup?: string;
}

export interface SpecSheet {
  design: PaperDesign;
  content: PaperContent;
  code: string;
  mode: 'live' | 'test';
  mark: BrandMark;
  issued?: { generation: number; at?: string };
  /** What the door reads beyond the scan code; the guard keeps it off the paper. */
  secrets?: DoorSecrets;
  /** The org's public site (`org.website`), for a `link: org-site` code. */
  orgSite?: string;
  /** The org's own pass colours, read when the design's palette is `brand`. */
  brand?: PassColours;
  /** Set only when `paper.add` is on and the kind is holder-printable: the claim QR then carries this print's code. */
  claimBase?: string;
  images: {
    logo?: ImageSource;
    art?: ImageSource;
    photo?: ImageSource;
    /** The template's print art by slot (`print-front`, `print-logo`, ...). */
    print?: Readonly<Record<string, ImageSource>>;
  };
}

/** The image refs the scene names; the PDF pen resolves each to its source. */
export function imageRefs(sheet: SpecSheet): Map<string, ImageSource> {
  const out = new Map<string, ImageSource>();
  const { images } = sheet;
  if (images.logo) out.set('logo', images.logo);
  if (images.photo) out.set('photo', images.photo);
  if (images.art) out.set('art', images.art);
  for (const [slot, src] of Object.entries(images.print ?? {})) out.set(`art:${slot}`, src);
  return out;
}

/** What the engine lays out for one print. Throws when the code cannot be drawn. */
export function specInput(
  pass: SpecPass,
  sheet: SpecSheet,
  spec: PrintDesign,
  zone: string,
): LayoutInput<SceneDrawing> {
  const { design: paper, content: c, images } = sheet;
  const credit = passbookCredit(sheet.mark);
  const custom = typeof paper.palette === 'object' ? paper.palette : undefined;
  const brand = paper.palette === 'brand' ? sheet.brand : undefined;
  const edits = editsOf(paper);
  const lists = blockListsOf(paper);
  const blocks = Object.keys(lists).length ? lists : undefined;
  return {
    design: spec,
    size: paper.size,
    ...(paper.faces ? { faces: paper.faces } : {}),
    content: layoutContent(c, zone),
    ...(blocks ? { blocks } : {}),
    options: Object.fromEntries(paper.custom?.options ?? []),
    colours: {
      pass: brand ?? c.colors,
      ...(brand ? { brand } : {}),
      ...(custom ? { custom } : {}),
    },
    ink: c.ink === 'mono' ? 'mono' : 'colour',
    mode: sheet.mode,
    ...(edits ? { edits } : {}),
    ...(paper.logo === 'hide' ? { logo: 'hide' as const } : {}),
    ...(paper.art?.focus ? { artFocus: paper.art.focus } : {}),
    images: {
      ...(images.logo ? { logo: 'logo' } : {}),
      ...(images.photo ? { photo: 'photo' } : {}),
      art: {
        ...(images.art ? { [c.art ?? 'artwork']: 'art' } : {}),
        ...Object.fromEntries(Object.keys(images.print ?? {}).map((s) => [s, `art:${s}`])),
      },
    },
    code: {
      value: sheet.code,
      draw: (symbology) => {
        const drawn = drawPaperCode(toSvg, symbology, sheet.code);
        if (!drawn) throw new Error(`The print code does not fit ${symbology}.`);
        return symbolOnly(drawn);
      },
    },
    second: {
      draw: (symbology, value) => {
        const drawn = drawPaperCode(toSvg, symbology, value);
        return drawn ? symbolOnly(drawn) : undefined;
      },
    },
    motifs: MOTIFS,
    ...(sheet.orgSite || sheet.claimBase
      ? {
          links: {
            ...(sheet.orgSite ? { orgSite: sheet.orgSite } : {}),
            ...(sheet.claimBase ? { claimBase: sheet.claimBase } : {}),
          },
        }
      : {}),
    ...(sheet.issued?.at
      ? { issued: { n: sheet.issued.generation, at: sheet.issued.at, zone } }
      : {}),
    ...(credit
      ? {
          credit: credit.text,
          creditMark: credit.mark,
          ...(credit.label ? { creditName: credit.name } : {}),
        }
      : {}),
    // What the door and the links hold: the guard keeps all of it off the paper.
    credentials: {
      scanCode: pass.scanCode,
      serial: pass.serial,
      tokens: [pass.authToken, pass.downloadToken],
      capabilityUrls: [pass.webServiceUrl],
      printCode: sheet.code,
      barcodeMessages: sheet.secrets?.barcodeMessages ?? [],
      lookup: sheet.secrets?.lookup,
    },
    parts: printContext().parts,
  };
}
