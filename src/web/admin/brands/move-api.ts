import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IdentityMovePreviewSchema } from '@/shared/contracts/identity-moves.ts';
import { OperationSchema } from '@/shared/contracts/operations.ts';
import { api } from '@/web/lib/api.ts';
import { useSession } from '@/web/lib/session.ts';
import { trackOperation } from '@/web/ui/operation/index.ts';

const MOVES = '/api/v1/platform/apple/identity-moves';

export interface PassMove {
  orgId: string;
  fromIdentityId: string;
  /** The source brand: an id, null for the organization's own passes, absent for any. */
  brandId?: string | null;
  templateId?: string;
  /** A brand id, or `org`. */
  toBrandId: string;
}

/** The identity move API is the platform's: only a platform admin can start a move. */
export function useCanMovePasses(): boolean {
  return useSession().isAdmin;
}

export function useMoveCount(move: PassMove | null) {
  return useQuery({
    queryKey: ['admin', 'brands', 'move-preview', move],
    enabled: move !== null,
    retry: false,
    queryFn: ({ signal }) =>
      api.get(`${MOVES}/preview`, IdentityMovePreviewSchema, {
        query: {
          orgId: move?.orgId ?? '',
          fromIdentityId: move?.fromIdentityId ?? '',
          ...(move?.brandId === undefined ? {} : { brandId: move.brandId ?? 'org' }),
          ...(move?.templateId ? { templateId: move.templateId } : {}),
          ...(move ? { toBrandId: move.toBrandId } : {}),
        },
        signal,
      }),
  });
}

export function useStartPassMove() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (move: PassMove) => {
      const op = await api.post(MOVES, OperationSchema, move, {
        headers: { 'idempotency-key': crypto.randomUUID() },
      });
      trackOperation(op);
      return op;
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin'] }),
  });
}
