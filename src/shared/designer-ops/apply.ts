import { renameIn } from '@/passkit/template/merge/renames.ts';
import type { Json, TemplateManifest } from '@/passkit/types.ts';
import { applyAccessOp } from '@/shared/designer-ops/apply-access.ts';
import { setBrandPart } from '@/shared/designer-ops/apply-brand.ts';
import { applyCounterOp } from '@/shared/designer-ops/apply-counters.ts';
import {
  addField,
  moveField,
  nudgeField,
  removeField,
  renameField,
  setFieldLink,
  setFieldSource,
  setFieldValue,
  updateField,
} from '@/shared/designer-ops/apply-fields.ts';
import { setLiveCodeAnchor } from '@/shared/designer-ops/apply-live-code.ts';
import {
  addInput,
  moveInput,
  removeInput,
  setBarcode,
  setDisplay,
  setList,
  setMeta,
  updateInput,
} from '@/shared/designer-ops/apply-more.ts';
import { setPaper } from '@/shared/designer-ops/apply-paper.ts';
import {
  applyPaperBlockOp,
  type Baselines,
  type RegionFaces,
  type RegionRules,
} from '@/shared/designer-ops/apply-paper-blocks.ts';
import { setPaperBack, setPaperSlot } from '@/shared/designer-ops/apply-paper-extras.ts';
import {
  addGenericLayout,
  setDictProp,
  setPassProp,
  setPoster,
  setStyle,
  setTarget,
} from '@/shared/designer-ops/apply-pass.ts';
import { setProfileChecks } from '@/shared/designer-ops/apply-profile-checks.ts';
import { applyActionsOp } from '@/shared/designer-ops/apply-scan-actions.ts';
import { applyScanOp } from '@/shared/designer-ops/apply-scan-display.ts';
import { setLookupInput } from '@/shared/designer-ops/apply-scan-lookup.ts';
import { setRolling } from '@/shared/designer-ops/apply-scan-rolling.ts';
import {
  addStamps,
  renameStampsInput,
  setArt,
  setGoal,
  setStampsInput,
  setStampsProp,
} from '@/shared/designer-ops/apply-stamps.ts';
import { applyWalletsOp } from '@/shared/designer-ops/apply-wallets.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import { setSlotImage } from '@/shared/designer-ops/images.ts';
import {
  type DesignOffer,
  paperDesignOf,
  pruneEdits,
  switchPaperBlocks,
} from '@/shared/designer-ops/paper-switch.ts';
import type { Op } from '@/shared/designer-ops/types.ts';

/** Rewrites every reference left to a renamed input, with the merge engine's own walk. */
function renameReferences(doc: DesignDoc, from: string, to: string): DesignDoc {
  const renamed = renameIn(
    {
      passJson: doc.passJson as Json,
      manifest: doc.manifest as unknown as TemplateManifest,
      files: {},
    },
    { kind: 'input', from, to },
  );
  return {
    ...doc,
    passJson: renamed.passJson as DesignDoc['passJson'],
    manifest: renamed.manifest as unknown as DesignDoc['manifest'],
  };
}

/** What `applyOp` may need beyond the op: the designs' own block lists, by region. */
export interface OpContext {
  baselines?: Baselines | undefined;
  /** The face each region is drawn on (the design detail's `regionFaces`): a move needs it. */
  faces?: RegionFaces | undefined;
  /** What each region takes (the detail's `regionRules`): its slot's kinds and block cap. */
  rules?: RegionRules | undefined;
  /** The baselines of the design a `paper` op switches to; `baselines` is then the design left. */
  switchTo?: Baselines | undefined;
  /** What the design a `paper` op switches to offers content edits; the edits it lacks are dropped. */
  offer?: DesignOffer | undefined;
}

export function applyOp(doc: DesignDoc, o: Op): DesignDoc {
  return applyOpWith(doc, o);
}

/** `applyOp` with the design baselines the block ops need; kept apart so `reduce(applyOp)` stays valid. */
export function applyOpWith(doc: DesignDoc, o: Op, ctx?: OpContext): DesignDoc {
  switch (o.op) {
    case 'meta':
      return setMeta(doc, o);
    case 'style':
      return setStyle(doc, o.style);
    case 'poster':
      return setPoster(doc, o.on);
    case 'target':
      return setTarget(doc, o.target);
    case 'poster-repair':
      return addGenericLayout(doc);
    case 'pass-prop':
      return setPassProp(doc, o.key, o.value);
    case 'dict-prop':
      return setDictProp(doc, o.key, o.value);
    case 'field-add':
      return addField(doc, o.group, o.key).doc;
    case 'field-remove':
      return removeField(doc, o.key);
    case 'field-move':
      return moveField(doc, o.key, o.group, o.index);
    case 'field-nudge':
      return nudgeField(doc, o.key, o.delta);
    case 'field-set':
      return updateField(doc, o.key, o.patch);
    case 'field-value':
      return setFieldValue(doc, o.key, o.value);
    case 'field-key':
      return renameField(doc, o.key, o.to);
    case 'field-source':
      return setFieldSource(doc, o.key, o.source, o.optional);
    case 'field-link':
      return setFieldLink(doc, o.key, o.on, o.optional);
    case 'input-add':
      return addInput(doc, o.spec);
    case 'input-set': {
      const next = updateInput(doc, o.name, o.patch);
      return o.patch.name && o.patch.name !== o.name && next !== doc
        ? renameReferences(renameStampsInput(next, o.name, o.patch.name), o.name, o.patch.name)
        : next;
    }
    case 'input-remove':
      return removeInput(doc, o.name);
    case 'sample-set':
      return { ...doc, manifest: { ...doc.manifest, sample: o.sample } };
    case 'input-move':
      return moveInput(doc, o.name, o.to);
    case 'display':
      return setDisplay(doc, o.part, o.expr);
    case 'barcode':
      return setBarcode(doc, o.settings);
    case 'profile-checks':
      return setProfileChecks(doc, o.checks);
    case 'scan-lookup':
      return setLookupInput(doc, o.input);
    case 'live-code':
      return setLiveCodeAnchor(doc, o.anchor);
    case 'scan-rolling':
      return setRolling(doc, o.interval);
    case 'list':
      return setList(doc, o.key, o.items);
    case 'paper': {
      const next = setPaper(doc, o.patch);
      if (
        !ctx?.switchTo ||
        paperDesignOf(doc.manifest.paper) === paperDesignOf(next.manifest.paper)
      )
        return next;
      const switched = switchPaperBlocks(next, ctx.baselines, ctx.switchTo);
      return ctx.offer
        ? {
            ...switched,
            manifest: {
              ...switched.manifest,
              paper: pruneEdits(switched.manifest.paper, ctx.offer),
            },
          }
        : switched;
    }
    case 'paper-slot':
      return setPaperSlot(doc, o.slot, o.edit);
    case 'paper-back':
      return setPaperBack(doc, o.blocks);
    case 'paper-block-add':
    case 'paper-block-remove':
    case 'paper-block-nudge':
    case 'paper-block-set':
    case 'paper-block-move':
    case 'paper-block-duplicate':
    case 'paper-region-reset':
      return applyPaperBlockOp(doc, o, ctx?.baselines, ctx?.faces, ctx?.rules);
    case 'image':
      return setSlotImage(doc, o.slot, o.asset);
    case 'brand':
      return setBrandPart(doc, o.part, o.own);
    case 'scan-display':
      return applyScanOp(doc, o);
    case 'stamps-add':
      return addStamps(doc, o.art);
    case 'stamps-goal':
      return setGoal(doc, o.goal);
    case 'stamps-set':
      return setStampsProp(doc, o.patch);
    case 'stamps-art':
      return setArt(doc, o.slot, o.asset);
    case 'stamps-input':
      return setStampsInput(doc, o.input);
    case 'counter-add':
    case 'counter-set':
    case 'counter-remove':
    case 'counter-scan':
      return applyCounterOp(doc, o);
    case 'scan-enable':
    case 'scan-action-add':
    case 'scan-action-set':
    case 'scan-action-kind':
    case 'scan-action-remove':
    case 'scan-action-move':
    case 'scan-window':
    case 'scan-flags':
      return applyActionsOp(doc, o);
    case 'access-enable':
    case 'access-disable':
    case 'access-plan-add':
    case 'access-plan-set':
    case 'access-plan-kind':
    case 'access-plan-remove':
    case 'access-plan-move':
    case 'access-rules':
    case 'access-suspend':
      return applyAccessOp(doc, o);
    case 'wallets-role':
    case 'wallets-roles':
    case 'wallets-type':
    case 'wallets-class-key':
    case 'wallets-subtype':
    case 'wallets-omit':
    case 'wallets-required':
    case 'wallets-image':
      return applyWalletsOp(doc, o);
  }
}
