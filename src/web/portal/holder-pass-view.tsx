import { Ban, ChevronRight, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import type { EffectiveChannels } from '../../shared/contracts/channels.ts';
import type { WalletOffer } from '../../shared/contracts/me.ts';
import type {
  WalletProvider,
  WalletProviderIssuance,
} from '../../shared/contracts/wallet-providers.ts';
import { CHANNEL_COPY } from '../../shared/copy/channels.ts';
import { HOLDER_COPY } from '../../shared/copy/holder.ts';
import { addLine, type DeviceInfo } from '../../shared/device.ts';
import { walletChoices } from '../../shared/wallet-choice.ts';
import { AppleWalletBadge } from '../ui/apple-wallet-badge.tsx';
import { BuddyArt } from '../ui/art/buddy-art.tsx';
import { Callout } from '../ui/callout.tsx';
import { AddBlock } from './add/add-block.tsx';
import { type AddAreaProps, addMode } from './add/area.ts';
import type { RenderBuddy } from './add/scan.tsx';
import { EndedCard, type EndedSignIn } from './ended-card.tsx';
import { Help, type HolderSupport, SendAgain } from './holder-parts.tsx';
import { HolderQuad } from './holder-quad.tsx';
import { doorPathOf, SaveMount, SaveSheet } from './save-phone.tsx';
import { OtherWays, WalletLead } from './wallet-choice.tsx';
import './holder-pass.css';
import './holder-others.css';

export type { HolderSupport } from './holder-parts.tsx';

export interface HolderPassViewProps {
  /** The pass stage: the portal's flippable card; /p's script-free one with its own toggle. */
  pass: ReactNode;
  /** Beside My passes' stack: no card column, and the stack's row is the Apple lead. */
  panel?: boolean;
  /** /p, a pass with a holder email: a My passes row in the other ways. */
  portalHref?: string | undefined;
  /** Under the card: the portal's Front / Details control. */
  toggle?: ReactNode;
  passTitle: string;
  orgName: string;
  state: 'active' | 'voided' | 'expired' | 'removed';
  /** The org's note with a removal (state removed). */
  removalMessage?: string | null;
  device: DeviceInfo;
  /** Null hides the Apple badge. */
  downloadHref: string | null;
  /** Available native alternatives, independent of the Apple registration state. */
  walletOffers: readonly WalletOffer[];
  /** The server's release gate per native wallet; disabled ones are not offered. */
  issuance?: Partial<Record<WalletProvider, WalletProviderIssuance>>;
  /** The absolute /p URL the add QR encodes; null hides the QR. */
  publicUrl: string | null;
  /** A rolling pass: nothing to save to this phone. */
  noSave?: boolean;
  /** Server-rendered presentation, separate from the page-opening QR. */
  barcodeHref?: string | undefined;
  support?: HolderSupport | null;
  /** An Apple device registration was reported (the portal knows; /p does not). */
  inWallet?: boolean;
  /** What each channel offers this holder; absent means every channel is on. */
  channels?: EffectiveChannels | undefined;
  /** The print page, when paper is on and the template lets the holder print. */
  printHref?: string | undefined;
  /** Under the add block: the portal's Details card. */
  details?: ReactNode;
  /** As the download starts: the card dips towards the badge. */
  onAdd?: () => void;
  /** Deal the side column in after the card (a deep link). */
  rise?: boolean;
  /** Something the holder must know before they go: the code changed. */
  notice?: string;
  /** /p: Send it again posts here; the portal has it in its menu instead. */
  resend?: { action: string; again: 'sent' | 'wait' | null };
  /** The portal: an ended pass offers Go to My passes here. */
  myPassesHref?: string;
  /** /p, an ended pass with a holder email: "Email me my passes" posts here. */
  signin?: EndedSignIn;
  /** The app's Buddy (its scene in view, click replay); /p's plays once on load. */
  buddy?: RenderBuddy;
  /** The pass's typed QuadCode; `live` when it rolls with the pass. Hidden when null. */
  quadCode?: { code: string; live: boolean } | null;
  /** /p: the server cannot tell a Mac from an iPad (MAC_REVEAL_SCRIPT shows the Mac's parts). */
  macUnsure?: boolean;
}

const ssrBuddy: RenderBuddy = (p) => <BuddyArt {...p} playOnLoad />;

/**
 * The holder's pass page under its header, one composition for the portal (/passes/:id) and the
 * public link (/p, rendered to static markup with the same CSS): the card (sticky at the left
 * from 1024), then a notice, the one lead for this device, the other ways as a quiet list, the
 * details and the org's help. The header above carries Refresh and More, so the lead only adds.
 */
export function HolderPassView(props: HolderPassViewProps) {
  const { state, device, publicUrl, support } = props;
  const mode = addMode(state, device, props.inWallet ?? false, publicUrl);
  const buddy = props.buddy ?? ssrBuddy;
  const appleOn = props.channels?.apple.on ?? true;
  const area: AddAreaProps | null =
    mode === 'off' || !appleOn
      ? null
      : {
          mode,
          device,
          publicUrl,
          qrLabel: HOLDER_COPY.qrAlt(props.passTitle),
          // The gaps around the badge are its clear space. Beside the QR only a Mac adds too;
          // elsewhere off the phone the badge downloads a file nothing opens.
          badge:
            props.downloadHref && (device.device !== 'other' || mode !== 'scan') ? (
              <AppleWalletBadge href={props.downloadHref} onClick={props.onAdd} className="p-0" />
            ) : null,
          // Apple's guidance accompanies the badge on every device.
          line: addLine(device),
          ...(props.macUnsure ? { macUnsure: true } : {}),
        };
  const ordered = walletChoices({
    device,
    apple: area !== null,
    browserHref: state === 'active' ? props.barcodeHref : undefined,
    offers: state === 'active' ? props.walletOffers : [],
    ...(props.issuance ? { issuance: props.issuance } : {}),
  });
  // A rolling pass is never saved: the phone choice becomes the plain door view.
  const choices = props.noSave
    ? ordered.map((c) => (c.id === 'phone' ? { ...c, id: 'browser' as const } : c))
    : ordered;
  const printable = state === 'active' ? props.printHref : undefined;
  const nothing = state === 'active' && choices.length === 0 && !printable;
  const help =
    state !== 'voided' &&
    state !== 'expired' &&
    !support?.platform &&
    (support?.email || support?.url)
      ? support
      : null;
  // On the iPhone the badge's card leads, so it is on the first screen; the pass follows it.
  const lead = mode === 'phone' && device.device === 'iphone';
  const apple = area ? <AddBlock {...area} buddy={buddy} /> : null;
  const [first, ...rest] = choices;
  // Beside the stack, the front's row already carries Apple's badge (or Show QR).
  const leadChoice = props.panel && first?.id === 'apple' ? undefined : first;
  // Saving to the phone needs the door view's own path; an ended pass drops any copy it holds.
  const doorPath = doorPathOf(publicUrl);
  const door =
    state === 'active' && !props.noSave && choices.some((c) => c.id === 'phone') ? doorPath : null;
  // A rolling pass holds no copy either: one saved before it rolled is dropped.
  const ended = (state !== 'active' || props.noSave) && doorPath ? doorPath : null;
  return (
    <div
      className="wl-holder"
      data-panel={props.panel || undefined}
      {...(door ? { 'data-save-phone': door } : {})}
      {...(ended ? { 'data-save-ended': ended } : {})}
      data-lead={lead ? 'add' : state === 'active' ? undefined : 'notice'}
      data-rise={props.rise || undefined}
    >
      {props.panel ? null : (
        <div className="wl-holder-pass">
          <div
            className={`relative isolate w-full ${state === 'active' ? 'max-w-[22rem]' : 'mx-auto max-w-[16rem] sm:mx-0'}`}
          >
            {props.pass}
          </div>
          {props.toggle}
        </div>
      )}
      <div className="wl-holder-add">
        {state === 'active' && props.notice ? (
          <div role="status">
            <Callout tone="info" icon={RefreshCw}>
              <strong>{CHANNEL_COPY.codesReplacedTitle}.</strong> {props.notice}
            </Callout>
          </div>
        ) : null}
        {state === 'active' && props.quadCode ? (
          <HolderQuad code={props.quadCode.code} live={props.quadCode.live} />
        ) : null}
        {state === 'active' ? null : (
          // A pass that cannot be added: the ended state, with the way on.
          <div className="wl-add-seat">
            <EndedCard
              state={state}
              orgName={props.orgName}
              message={props.removalMessage}
              myPassesHref={props.myPassesHref}
              signin={props.signin}
              support={support}
            />
          </div>
        )}
        {state === 'active' && (leadChoice || !props.panel) ? (
          <WalletLead
            choice={leadChoice}
            apple={apple}
            buddy={buddy}
            printHref={printable}
            door={door}
          />
        ) : null}
        {nothing ? (
          <div role="status">
            <Callout tone="info" icon={Ban}>
              {HOLDER_COPY.noTicket(props.orgName)}
            </Callout>
          </div>
        ) : null}
      </div>
      {state === 'active' ? (
        <div className="wl-holder-more">
          <OtherWays
            choices={rest}
            apple={apple}
            printHref={first && (first.id !== 'apple' || apple) ? printable : undefined}
            portalHref={props.portalHref}
            door={door}
            phoneLead={first?.id === 'phone'}
            extra={
              props.resend ? (
                <SendAgain action={props.resend.action} again={props.resend.again} />
              ) : null
            }
          />
        </div>
      ) : null}
      {props.details ? (
        <div className="wl-holder-details">
          {state === 'active' ? (
            props.details
          ) : (
            <details className="wl-ended-details">
              <summary>
                <ChevronRight aria-hidden />
                {HOLDER_COPY.details}
              </summary>
              {props.details}
            </details>
          )}
        </div>
      ) : null}
      {help ? (
        <div className="wl-holder-help border-t border-border pt-4">
          <Help support={help} />
        </div>
      ) : null}
      {door ? <SaveSheet /> : null}
      <SaveMount door={door ?? ended} />
    </div>
  );
}
