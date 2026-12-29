import { useEffect, useRef } from 'react';
import {
  type ProfileSharingItem,
  ProfileSharingItemSchema,
} from '@/shared/contracts/profile-sharing-inbox.ts';
import { api, PAGE_FETCH_TIMEOUT_MS } from '../../lib/api.ts';
import { toast } from '../../ui/index.ts';

export function ReceiptEntry({
  locator,
  userId,
  current,
  select,
  used,
}: {
  locator: string;
  userId: string;
  current: () => boolean;
  select: (item: ProfileSharingItem) => void;
  used: () => void;
}) {
  const started = useRef(false);
  const callbacks = useRef({ current, select, used });
  callbacks.current = { current, select, used };
  useEffect(() => {
    if (started.current || !callbacks.current.current()) return;
    started.current = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const item = await api.post(
          '/api/v1/me/profile/sharing/receipt/preview',
          ProfileSharingItemSchema,
          { locator },
          {
            headers: { 'x-passbook-account': userId },
            signal: controller.signal,
            timeoutMs: PAGE_FETCH_TIMEOUT_MS,
          },
        );
        if (controller.signal.aborted || !callbacks.current.current()) return;
        if (
          item.delegation ||
          item.state !== 'pending' ||
          item.required ||
          item.askAt !== 'first_scan' ||
          item.policy.purpose !== 'visit_receipt' ||
          item.policy.channel !== 'email_delivery'
        )
          throw new Error('Different sharing request');
        callbacks.current.select(item);
      } catch (error) {
        if (!controller.signal.aborted && callbacks.current.current())
          toast.error(error, 'Could not open receipt');
      } finally {
        if (!controller.signal.aborted) callbacks.current.used();
      }
    })();
    return () => {
      controller.abort();
      started.current = false;
    };
  }, [locator, userId]);
  return null;
}
