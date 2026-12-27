import './preload-barcode.ts';
import { type InfiniteData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import type { MyPassListSchema } from '@/shared/contracts/me.ts';
import type { PassView } from '@/shared/pass-view/index.ts';
import { useSession } from '../lib/session.ts';
import { localZone } from '../lib/timezones.ts';
import { PassCardStage } from '../pass-card/index.tsx';
import { Buddy, detailError, Skeleton } from '../ui/index.ts';
import { myPassesKey, myPassQuery } from './api.ts';
import { browserDevice } from './device.ts';
import { HolderCardsPanel } from './holder-cards.tsx';
import { HolderPassView } from './holder-pass-view.tsx';
import { LiveCode } from './live-code.tsx';
import { PassDetails } from './pass-details.tsx';
import { PassHeader } from './pass-header.tsx';
import { type HolderState, holderPassName, holderState, type MyPass, toView } from './pass-view.ts';
import { isPendingRefresh } from './refresh.ts';
import { ProfileSharing } from './sharing/profile-sharing.tsx';
import { TagsCard } from './tags-card.tsx';
import { publicUrlOf } from './wallet-actions.tsx';
import './portal.css';

type Page = typeof MyPassListSchema._output;

/** The list's copy of the pass, so a tile click shows the card on the first frame. */
export function fromList(
  client: ReturnType<typeof useQueryClient>,
  id: string,
): MyPass | undefined {
  const list = client.getQueryData<InfiniteData<Page>>(myPassesKey);
  return list?.pages.flatMap((p) => p.items).find((p) => p.id === id);
}

export function Detail({
  pass,
  view,
  state,
  dealt,
  panel = false,
}: {
  pass: MyPass;
  view: PassView;
  state: HolderState;
  dealt: boolean;
  /** Beside My passes' stack (master-detail): the stack holds the card and its add row. */
  panel?: boolean;
}) {
  const [dip, setDip] = useState(0);
  const [claimRevision, setClaimRevision] = useState(0);
  const [device] = useState(browserDevice);
  const { authed } = useSession();
  const title = holderPassName(pass, authed?.user);
  const stale = state === 'voided' || state === 'removed';
  const publicUrl = publicUrlOf(pass.pageUrl ?? pass.downloadUrl);
  const printUrl = pass.holderPrint && publicUrl ? `${publicUrl}/print` : undefined;
  return (
    <HolderPassView
      panel={panel}
      pass={
        panel ? null : (
          <PassCardStage
            view={view}
            enter={dealt}
            dim={state !== 'active'}
            removed={state === 'removed'}
            mint={stale ? undefined : `${pass.modifiedAt}:${pass.lastRefreshedAt}`}
            settle={pass.status}
            dip={dip}
            syncing={isPendingRefresh(pass, Date.now())}
            transitionName={`pass-${pass.id}`}
          />
        )
      }
      passTitle={title}
      orgName={pass.orgName}
      state={state}
      removalMessage={pass.removalMessage}
      device={device}
      downloadHref={pass.downloadUrl}
      channels={pass.channels}
      printHref={printUrl}
      noSave={Boolean(pass.rolling)}
      quadCode={pass.quadCode ? { code: pass.quadCode, live: Boolean(pass.rolling) } : null}
      walletOffers={pass.presentationEligible === true ? pass.walletOffers : []}
      issuance={pass.walletIssuance}
      barcodeHref={
        // On the phone that adds, the badge leads and the card carries the code.
        pass.presentationEligible === true &&
        pass.channels?.mobile.on !== false &&
        device.device !== 'iphone'
          ? `/api/v1/me/passes/${encodeURIComponent(pass.id)}/barcode`
          : undefined
      }
      publicUrl={publicUrl}
      support={pass.support}
      myPassesHref="/passes"
      inWallet={pass.inWallet}
      onAdd={() => setDip((n) => n + 1)}
      rise={dealt}
      details={
        // Fragments: with no tags and an empty back the details area stays empty, so no gap.
        <>
          {state === 'active' && pass.rolling && pass.channels?.mobile.on !== false ? (
            <LiveCode passId={pass.id} intervalS={pass.rolling.intervalS} paint={pass.livePaint} />
          ) : null}
          {state === 'active' && pass.channels?.nfc.on !== false ? (
            <TagsCard tags={pass.tags} orgName={pass.orgName} />
          ) : null}
          {state === 'active' && pass.mode === 'test' && authed ? (
            <>
              {authed.amr === 'oidc' ? (
                <HolderCardsPanel
                  key={`${authed.user.id}:${pass.id}`}
                  userId={authed.user.id}
                  passId={pass.id}
                  canAdd={pass.channels?.nfc.on !== false}
                  onClaim={() => setClaimRevision((n) => n + 1)}
                />
              ) : null}
              <div id="test-sharing">
                <ProfileSharing
                  key={claimRevision}
                  session={authed}
                  passId={pass.id}
                  atAddition={claimRevision > 0}
                />
              </div>
            </>
          ) : null}
          <PassDetails
            passJson={pass.passJson}
            view={view}
            locale={navigator.language}
            now={new Date()}
            timeZone={localZone()}
          />
        </>
      }
      buddy={(props) => <Buddy {...props} />}
    />
  );
}

export function PassDetailPage({ passId }: { passId: string }) {
  const client = useQueryClient();
  const [seed] = useState(() => fromList(client, passId));
  // A detail already in the cache is complete, with or without support: never read it again for that.
  const [loaded] = useState(() => !!client.getQueryData(myPassQuery(passId).queryKey));
  const query = useQuery({
    ...myPassQuery(passId),
    ...(seed && !loaded
      ? {
          initialData: seed,
          // A list row carries no support contacts: read the detail for them, once.
          initialDataUpdatedAt: 0,
        }
      : {}),
  });

  // One header in every state, so the h1 keeps its node (and focus) as the pass arrives.
  const pass = query.data;
  const view = useMemo(() => (pass ? toView(pass) : null), [pass]);
  const state = pass && view ? holderState(pass, view) : 'active';
  const header = <PassHeader pass={pass} view={view} state={state} />;
  if (pass && view) {
    // Arriving from the grid, the card morphs in; a deep link deals it instead.
    return (
      <>
        {header}
        <Detail pass={pass} view={view} state={state} dealt={!seed} />
      </>
    );
  }
  if (query.isError) {
    // A pass that is not there is an entity not found: the torn pass the buddy mends.
    return detailError(query, { entity: 'pass', to: '/', back: 'My passes', header });
  }
  return (
    <>
      {header}
      <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)] lg:gap-x-12" aria-busy="true">
        <Skeleton className="mx-auto h-[28rem] w-full max-w-[22rem]" />
        <Skeleton className="h-48" />
      </div>
    </>
  );
}
