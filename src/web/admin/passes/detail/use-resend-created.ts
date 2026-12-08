import { useQueryClient } from '@tanstack/react-query';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import type { SessionResponse } from '@/shared/contracts/session.ts';
import { sessionQuery } from '../../../lib/session.ts';
import { toast } from '../../../ui/index.ts';
import { usePassActions } from '../api.ts';
import { reportEmailError } from '../email-outcome.ts';
import { newKey } from '../format.ts';

/** Resend the holder email from the created callout; drops the result when the signed-in user changed. */
export function useResendCreated(p: PassDetailDto, readOnly: boolean, dismiss: () => void) {
  const client = useQueryClient();
  const actions = usePassActions(p.id);
  return () => {
    if (readOnly) return;
    const user = () => {
      const s = client.getQueryData<SessionResponse>(sessionQuery.queryKey);
      return s?.authenticated ? s.user.id : null;
    };
    const userId = user();
    if (userId === null) return;
    void actions.resendEmail
      .mutateAsync({ key: newKey() })
      .then(() => {
        if (user() !== userId) return;
        toast.info(`Email queued to ${p.holderEmail}`);
        if (user() !== userId) return;
        dismiss();
      })
      .catch((error: unknown) => {
        if (user() !== userId) return;
        reportEmailError(error);
      });
  };
}
