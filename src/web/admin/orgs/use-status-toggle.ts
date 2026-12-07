import { toast } from '@/web/ui/index.ts';
import { useSetOrgStatus } from './queries.ts';

/** Suspend is undone from its toast; Reactivate just runs. Neither asks first. */
export function useStatusToggle(orgId: string) {
  const setStatus = useSetOrgStatus(orgId);
  const suspend = async () => {
    try {
      await setStatus.mutateAsync('suspended');
      toast.undo('Organization suspended', () => setStatus.mutateAsync('active'));
    } catch (cause) {
      toast.error(cause, 'Could not suspend');
    }
  };
  const reactivate = async () => {
    try {
      await setStatus.mutateAsync('active');
      toast.success('Organization reactivated');
    } catch (cause) {
      toast.error(cause, 'Could not reactivate');
    }
  };
  return { suspend, reactivate, pending: setStatus.isPending };
}
