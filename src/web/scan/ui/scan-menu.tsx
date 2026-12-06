import * as Primitive from '@radix-ui/react-dropdown-menu';
import {
  Activity,
  ArrowLeftRight,
  BellRing,
  BookOpen,
  Check,
  ChevronRight,
  GraduationCap,
  Hand,
  LayoutDashboard,
  LogOut,
  Nfc,
  QrCode,
  ScanBarcode,
  ShieldUser,
  Sun,
  Timer,
  Unplug,
  UserRoundCog,
  UserRoundX,
  Volume2,
  Wallet,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_HANDHELD_COPY } from '../../../shared/copy/scan-handheld.ts';
import { SCAN_TAG_COPY } from '../../../shared/copy/scan-tags.ts';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useIgnoreOpeningGesture,
} from '../../ui/dropdown-menu.tsx';
import { PUSH_COPY } from '../push/copy.ts';
import type { PushControl } from '../push/use-push.ts';
import { MenuTrigger } from './capsule.tsx';
import { UI_COPY } from './copy.ts';

const PRACTICE_MENU = { label: 'Practice', approval: 'Greenlight practice' } as const;

export type CameraChoice = 'back' | 'back-wide' | 'front';

export const READER_TIPS = [
  'Hold the top of the iPhone near the reader.',
  'If asked, unlock with Face ID, then hold it near again.',
  'Still nothing? Scan the barcode instead.',
  'Or enter a code, name or full email.',
] as const;

const CHECK_ITEM =
  'relative flex min-h-11 cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-base text-fg outline-hidden max-sm:min-h-11 pointer-coarse:min-h-11 data-highlighted:bg-state-hover-tint data-highlighted:text-fg-strong [&_svg]:size-4 [&_svg]:shrink-0';

function CheckItem({
  icon,
  checked,
  onCheckedChange,
  disabled,
  children,
}: {
  icon: ReactNode;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const opening = useIgnoreOpeningGesture();
  return (
    <Primitive.CheckboxItem
      checked={checked}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
      onSelect={(e) => e.preventDefault()}
      {...opening}
      className={CHECK_ITEM}
    >
      <span className="text-fg-muted">{icon}</span>
      <span className="flex-1">{children}</span>
      <Primitive.ItemIndicator>
        <Check aria-hidden className="text-accent-fg" />
      </Primitive.ItemIndicator>
    </Primitive.CheckboxItem>
  );
}

export interface ScanMenuProps {
  sound: boolean;
  onSound: (v: boolean) => void;
  holdResults: boolean;
  onHoldResults: (v: boolean) => void;
  /** Opens the Sound sheet; the menu row then leads there instead of toggling. */
  onSoundSheet?: () => void;
  /** A handheld: its own settings, and a note when the device cannot buzz. */
  handheld?: {
    sunlight: boolean;
    onSunlight: (v: boolean) => void;
    leftHand: boolean;
    onLeftHand: (v: boolean) => void;
    canBuzz: boolean;
  };
  camera: CameraChoice;
  cameraAvailable?: boolean;
  hasWide?: boolean;
  onCamera: (v: CameraChoice) => void;
  /** The scanner has a reader: Reader tips shows. */
  hasReader?: boolean;
  onReaderTips?: () => void;
  /** The hardware sheet, from the menu where there is no input bar (the operator desk). */
  onReader?: () => void;
  /** Staff sign-in is on. */
  canSwitchStaff?: boolean;
  onSwitchStaff?: () => void;
  /** A paired phone can face a customer; absent for terminals and admin sessions. */
  /** Assign tag: absent when this scanner cannot assign; disabled offline. */
  tags?: { offline: boolean; onSelect: () => void } | null;
  /** Web Push on this device; absent when the browser or platform has none. */
  push?: PushControl | null;
  /** Manager PIN or admin principal: opens the admin scanning pages. */
  onManage?: () => void;
  onAddScanner?: () => void;
  /** An admin session exists: ends it. */
  onPolarisSignOut?: () => void;
  /** Accepted passes: absent where the sheet is hidden. */
  onAccepted?: (() => void) | undefined;
  /** Practice: replay a round, disabled with its reason while it cannot run; `approval` for managers. */
  practice?: { label: string; note?: string; onSelect: () => void; approval?: () => void } | null;
  onShift: () => void;
  onEndShift: () => void;
  /** The last item: a paired device unpairs, an admin stops scanning as admin. */
  leave: 'unpair' | 'stop-admin';
  onLeave: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** One list: an action sheet on a phone, a dropdown from 640 px (the kit's menu does both). */
export function ScanMenu(p: ScanMenuProps) {
  return (
    <DropdownMenu {...(p.open === undefined ? {} : { open: p.open })} onOpenChange={p.onOpenChange}>
      <DropdownMenuTrigger asChild>
        <MenuTrigger />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="z-[60] min-w-72 [&_[role=menuitem]]:min-h-11 [&_[role=menuitem]]:text-base"
      >
        <DropdownMenuItem onSelect={p.onShift}>
          <Activity aria-hidden />
          This shift
        </DropdownMenuItem>
        {p.onAccepted ? (
          <DropdownMenuItem onSelect={p.onAccepted} data-testid="scan-menu-accepted">
            <Wallet aria-hidden />
            Accepted passes
            <ChevronRight aria-hidden className="ms-auto" />
          </DropdownMenuItem>
        ) : null}
        {p.tags ? (
          <DropdownMenuItem
            disabled={p.tags.offline}
            onSelect={p.tags.onSelect}
            data-testid="scan-menu-assign-tag"
          >
            <Nfc aria-hidden />
            {SCAN_TAG_COPY.menu.assign}
            {p.tags.offline ? (
              <span className="ms-auto text-xs text-fg-muted">{SCAN_TAG_COPY.menu.offline}</span>
            ) : null}
          </DropdownMenuItem>
        ) : null}
        {p.onSoundSheet ? (
          <DropdownMenuItem onSelect={p.onSoundSheet} data-testid="scan-menu-sound">
            <Volume2 aria-hidden />
            Sound
            <span className="ms-auto text-sm text-fg-muted">{p.sound ? 'On' : 'Off'}</span>
          </DropdownMenuItem>
        ) : (
          <CheckItem icon={<Volume2 aria-hidden />} checked={p.sound} onCheckedChange={p.onSound}>
            Sound
            {p.handheld && !p.handheld.canBuzz ? (
              <span className="block text-sm text-fg-muted">
                {SCAN_HANDHELD_COPY.menu.noVibration}
              </span>
            ) : null}
          </CheckItem>
        )}
        <CheckItem
          icon={<Hand aria-hidden />}
          checked={p.holdResults}
          onCheckedChange={p.onHoldResults}
        >
          Keep results until tapped
        </CheckItem>
        {p.push ? (
          <CheckItem
            icon={<BellRing aria-hidden />}
            checked={p.push.on}
            onCheckedChange={p.push.onToggle}
            disabled={p.push.busy || p.push.denied}
          >
            {PUSH_COPY.menu}
            {p.push.denied ? (
              <span className="block text-sm text-fg-muted">{PUSH_COPY.denied}</span>
            ) : null}
          </CheckItem>
        ) : null}
        {p.handheld ? (
          <>
            <CheckItem
              icon={<Sun aria-hidden />}
              checked={p.handheld.sunlight}
              onCheckedChange={p.handheld.onSunlight}
            >
              {SCAN_HANDHELD_COPY.menu.sunlight}
            </CheckItem>
            <CheckItem
              icon={<ArrowLeftRight aria-hidden />}
              checked={p.handheld.leftHand}
              onCheckedChange={p.handheld.onLeftHand}
            >
              {SCAN_HANDHELD_COPY.menu.leftHand}
            </CheckItem>
          </>
        ) : null}
        <DropdownMenuSeparator />
        {p.cameraAvailable !== false ? (
          <>
            <DropdownMenuLabel>Camera</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={p.camera}
              onValueChange={(v) => p.onCamera(v as CameraChoice)}
            >
              <DropdownMenuRadioItem value="back">Back</DropdownMenuRadioItem>
              {p.hasWide !== false ? (
                <DropdownMenuRadioItem value="back-wide">Back wide</DropdownMenuRadioItem>
              ) : null}
              <DropdownMenuRadioItem value="front">Front</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </>
        ) : null}
        {p.onReader ? (
          <DropdownMenuItem onSelect={p.onReader} data-testid="scan-menu-reader">
            <ScanBarcode aria-hidden />
            Reader
          </DropdownMenuItem>
        ) : null}
        {p.hasReader && p.cameraAvailable !== false ? (
          <DropdownMenuItem onSelect={p.onReaderTips}>
            <BookOpen aria-hidden />
            Reader tips
          </DropdownMenuItem>
        ) : null}
        {p.practice ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{PRACTICE_MENU.label}</DropdownMenuLabel>
            <DropdownMenuItem
              disabled={Boolean(p.practice.note)}
              onSelect={p.practice.onSelect}
              data-testid="scan-menu-practice"
            >
              <GraduationCap aria-hidden />
              {p.practice.label}
              {p.practice.note ? (
                <span className="ms-auto text-xs text-fg-muted">{p.practice.note}</span>
              ) : null}
            </DropdownMenuItem>
            {p.practice.approval ? (
              <DropdownMenuItem
                onSelect={p.practice.approval}
                data-testid="scan-menu-practice-approval"
              >
                <ShieldUser aria-hidden />
                {PRACTICE_MENU.approval}
              </DropdownMenuItem>
            ) : null}
          </>
        ) : null}
        <DropdownMenuSeparator />
        {p.canSwitchStaff ? (
          <DropdownMenuItem onSelect={p.onSwitchStaff}>
            <UserRoundCog aria-hidden />
            Switch staff
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={p.onEndShift}>
          <Timer aria-hidden />
          {SCAN_COPY.actions.endShift}
        </DropdownMenuItem>
        {p.onAddScanner ? (
          <DropdownMenuItem onSelect={p.onAddScanner} data-testid="scan-menu-add-scanner">
            <QrCode aria-hidden />
            {UI_COPY.addScanner}
          </DropdownMenuItem>
        ) : null}
        {p.onManage ? (
          <DropdownMenuItem onSelect={p.onManage} data-testid="scan-menu-manage">
            <LayoutDashboard aria-hidden />
            {UI_COPY.manage}
          </DropdownMenuItem>
        ) : null}
        {p.onPolarisSignOut ? (
          <DropdownMenuItem onSelect={p.onPolarisSignOut} data-testid="scan-menu-polaris-out">
            <UserRoundX aria-hidden />
            {UI_COPY.signOutPolaris}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onSelect={p.onLeave}>
          {p.leave === 'unpair' ? <Unplug aria-hidden /> : <LogOut aria-hidden />}
          {p.leave === 'unpair' ? 'Unpair this device' : 'Stop scanning as admin'}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
