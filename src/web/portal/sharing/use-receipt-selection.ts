import { type Dispatch, type SetStateAction, useEffect, useRef } from 'react';
import type { ProfileSharingItem } from '@/shared/contracts/profile-sharing-inbox.ts';
import type { View } from './use-profile-sharing.ts';

export function useReceiptSelection(
  view: View,
  setView: Dispatch<SetStateAction<View>>,
  current: () => boolean,
  open: (id: string) => Promise<void>,
) {
  const receipt = useRef<string | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    const id = receipt.current;
    if (!id || view.state !== 'ready' || !view.items.some((item) => item.requestId === id)) return;
    receipt.current = null;
    void openRef.current(id);
  }, [view]);
  const selectReceipt = (item: ProfileSharingItem) => {
    if (!current()) return;
    receipt.current = item.requestId;
    setView((old) =>
      old.state === 'ready'
        ? { ...old, items: [item, ...old.items.filter((row) => row.requestId !== item.requestId)] }
        : old,
    );
  };
  return {
    selectReceipt,
    cancelReceipt: () => {
      receipt.current = null;
    },
  };
}

export function mergeReceiptPage(old: View, items: ProfileSharingItem[], append: boolean) {
  if (!append || old.state !== 'ready') return items;
  return [
    ...old.items,
    ...items.filter((item) => !old.items.some((row) => row.requestId === item.requestId)),
  ];
}
