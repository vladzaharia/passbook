import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import { uniqueKey } from '@/shared/designer-ops/apply-fields.ts';
import type {
  Baselines,
  RegionFaces,
  RegionRules,
} from '@/shared/designer-ops/apply-paper-blocks.ts';
import { allKeys, type DesignDoc, type Selection } from '@/shared/designer-ops/doc.ts';
import { assetsPayload } from '@/shared/designer-ops/images.ts';
import type { Op } from '@/shared/designer-ops/types.ts';

const LIMIT = 100;
/** Edits of the same thing within this many ms are one undo step (typing). */
const COALESCE_MS = 1000;

export interface DesignerState {
  doc: DesignDoc;
  past: DesignDoc[];
  future: DesignDoc[];
  /** What was last saved (or loaded); the unsaved check compares against it. */
  saved: DesignDoc;
  select: Selection;
  /** Set by an add, so the new row can take focus and play its entrance. */
  added: { kind: 'field' | 'input'; key: string; n: number } | null;
  merge: { key: string; at: number } | null;
}

export type Action =
  | {
      type: 'edit';
      op: Op;
      merge?: string;
      at?: number;
      baselines?: Baselines;
      faces?: RegionFaces;
      rules?: RegionRules;
      switchTo?: Baselines;
    }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'select'; select: Selection }
  /** A save went through: `doc` (with server hashes) is the new baseline for `snapshot`, the document that was sent. */
  | { type: 'saved'; doc: DesignDoc; snapshot?: DesignDoc }
  | { type: 'reset'; doc: DesignDoc };

export function initialState(doc: DesignDoc, saved: DesignDoc = doc): DesignerState {
  return {
    doc,
    past: [],
    future: [],
    saved,
    select: { section: 'style' },
    added: null,
    merge: null,
  };
}

export function designerReducer(state: DesignerState, action: Action): DesignerState {
  switch (action.type) {
    case 'edit': {
      let op = action.op;
      // The key of a new field is fixed here, so replaying the op gives the same document.
      if (op.op === 'field-add' && !op.key) op = { ...op, key: uniqueKey(state.doc.passJson) };
      const doc = applyOpWith(state.doc, op, {
        baselines: action.baselines,
        faces: action.faces,
        rules: action.rules,
        switchTo: action.switchTo,
      });
      if (doc === state.doc) return state;
      const at = action.at ?? 0;
      const joins =
        action.merge !== undefined &&
        state.merge?.key === action.merge &&
        at - state.merge.at < COALESCE_MS &&
        state.past.length > 0;
      const past = joins ? state.past : [...state.past, state.doc].slice(-LIMIT);
      const added =
        op.op === 'field-add' && op.key
          ? { kind: 'field' as const, key: op.key, n: (state.added?.n ?? 0) + 1 }
          : op.op === 'input-add'
            ? { kind: 'input' as const, key: op.spec.name, n: (state.added?.n ?? 0) + 1 }
            : state.added;
      // A renamed field or input keeps the selection.
      const renamed =
        op.op === 'field-key' && state.select.key === op.key
          ? op.to
          : op.op === 'input-set' && op.patch.name && state.select.key === op.name
            ? op.patch.name
            : undefined;
      return {
        ...state,
        doc,
        past,
        future: [],
        select: renamed ? { ...state.select, key: renamed } : state.select,
        added,
        merge: action.merge !== undefined ? { key: action.merge, at } : null,
      };
    }
    case 'undo': {
      const previous = state.past.at(-1);
      if (!previous) return state;
      return {
        ...state,
        doc: previous,
        past: state.past.slice(0, -1),
        future: [state.doc, ...state.future],
        merge: null,
      };
    }
    case 'redo': {
      const [next, ...future] = state.future;
      if (!next) return state;
      return { ...state, doc: next, past: [...state.past, state.doc], future, merge: null };
    }
    case 'select':
      return { ...state, select: action.select };
    case 'saved': {
      if (!action.snapshot) return { ...state, saved: action.doc, merge: null };
      // Nothing changed while saving: the saved document is the document.
      if (action.snapshot === state.doc)
        return { ...initialState(action.doc), select: state.select };
      // Edits made during the save stay. Files that were sent and not touched since take the
      // server's hash, so they do not read as unsaved.
      const sent = action.snapshot.assets;
      const stored = new Map(action.doc.assets.map((a) => [a.name, a]));
      const assets = state.doc.assets.map((a) => {
        const was = sent.find((s) => s.name === a.name);
        const now = stored.get(a.name);
        return was && now && was.upload === a.upload && was.sha1 === a.sha1 ? now : a;
      });
      return { ...state, saved: action.doc, doc: { ...state.doc, assets }, merge: null };
    }
    case 'reset':
      return { ...initialState(action.doc), select: state.select };
  }
}

/** Exact save payload identity, also used to associate checks with the current document. */
export function signature(doc: DesignDoc): string {
  return JSON.stringify([doc.passJson, doc.manifest, assetsPayload(doc.assets)]);
}

export function isDirty(state: DesignerState): boolean {
  return state.doc !== state.saved && signature(state.doc) !== signature(state.saved);
}

export const canUndo = (s: DesignerState): boolean => s.past.length > 0;
export const canRedo = (s: DesignerState): boolean => s.future.length > 0;

/** Keeps the selection pointing at something that exists after an edit or undo. */
export function validSelection(state: DesignerState): Selection {
  const { select, doc } = state;
  if (
    select.section.endsWith('Fields') &&
    select.key &&
    !allKeys(doc.passJson, doc.target).includes(select.key)
  )
    return { section: select.section };
  return select;
}
