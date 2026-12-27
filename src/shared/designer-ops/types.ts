import type { LiveCodeAnchor } from '@/passkit/art/placement.ts';
import type { BrandPartName } from '@/passkit/template/brand.ts';
import type { BackBlock, SlotEdit } from '@/passkit/template/paper-extras.ts';
import type { PassStyle } from '@/passkit/types.ts';
import type { PassCheck } from '@/shared/contracts/profile-sharing.ts';
import type { AccessOp } from '@/shared/designer-ops/apply-access.ts';
import type { CounterOp } from '@/shared/designer-ops/apply-counters.ts';
import type { BarcodeSettings, ListKey } from '@/shared/designer-ops/apply-more.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import type { ActionsOp } from '@/shared/designer-ops/apply-scan-actions.ts';
import type { ScanOp } from '@/shared/designer-ops/apply-scan-display.ts';
import type { ArtSlot } from '@/shared/designer-ops/apply-stamps.ts';
import type { WalletsOp } from '@/shared/designer-ops/apply-wallets.ts';
import type { Source } from '@/shared/designer-ops/bindings.ts';
import type { DraftAsset, GroupId, Target } from '@/shared/designer-ops/doc.ts';
import type { InputSpec } from '@/shared/designer-ops/inputs.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import type { RollingInterval } from '@/shared/rolling-code.ts';

/** Every edit the designer makes. Plain data, so the history can replay and tests can read it. */
export type Op =
  | { op: 'meta'; name?: string; description?: string }
  | { op: 'style'; style: PassStyle }
  | { op: 'poster'; on: boolean }
  | { op: 'target'; target: Target }
  | { op: 'poster-repair' }
  | { op: 'pass-prop'; key: string; value: unknown }
  | { op: 'dict-prop'; key: string; value: unknown }
  | { op: 'field-add'; group: GroupId; key?: string }
  | { op: 'field-remove'; key: string }
  | { op: 'field-move'; key: string; group: GroupId; index: number }
  | { op: 'field-nudge'; key: string; delta: -1 | 1 }
  | { op: 'field-set'; key: string; patch: Record<string, unknown> }
  | { op: 'field-value'; key: string; value: string }
  | { op: 'field-key'; key: string; to: string }
  | { op: 'field-source'; key: string; source: Source; optional: boolean }
  | { op: 'field-link'; key: string; on: boolean; optional: boolean }
  | { op: 'input-add'; spec: InputSpec }
  | { op: 'input-set'; name: string; patch: Partial<InputSpec> }
  | { op: 'input-remove'; name: string }
  /** Replaces the whole sample input (the Workbench's JSON view of it). */
  | { op: 'sample-set'; sample: Record<string, unknown> }
  | { op: 'input-move'; name: string; to: number }
  | { op: 'display'; part: 'title' | 'subtitle'; expr: string }
  | { op: 'barcode'; settings: BarcodeSettings }
  | { op: 'scan-lookup'; input: string }
  | { op: 'profile-checks'; checks: PassCheck[] }
  /** Sets the rolling code interval in seconds; null turns rolling off. */
  | { op: 'scan-rolling'; interval: RollingInterval | null }
  /** Moves the LiveCode lockup on poster art; the compositor's refusals leave the template as it is. */
  | { op: 'live-code'; anchor: LiveCodeAnchor }
  | { op: 'list'; key: ListKey; items: Record<string, unknown>[] }
  | { op: 'paper'; patch: PaperPatch }
  | { op: 'paper-slot'; slot: string; edit: SlotEdit | null }
  | { op: 'paper-back'; blocks: BackBlock[] }
  | { op: 'image'; slot: string; asset: DraftAsset | null }
  | { op: 'brand'; part: BrandPartName; own: boolean }
  | { op: 'stamps-add'; art: Partial<Record<ArtSlot, DraftAsset>> }
  | { op: 'stamps-goal'; goal: number }
  | { op: 'stamps-set'; patch: { tilt?: boolean; keepReady?: boolean; maximum?: number } }
  | { op: 'stamps-art'; slot: ArtSlot; asset: DraftAsset | null }
  | { op: 'stamps-input'; input: string }
  | PaperBlockOp
  | CounterOp
  | ScanOp
  | ActionsOp
  | AccessOp
  | WalletsOp;
