import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  type KitPiece,
  type KitPrintRequest,
  RequirePracticeSchema,
} from '@/shared/contracts/scan-practice.ts';
import {
  type TrainingFacts,
  type TrainingSetupSave,
  TrainingSetupStateSchema,
} from '@/shared/contracts/scan-training-setup.ts';
import { api } from '@/web/lib/api.ts';
import { sessionKeys } from './api.ts';

const BASE = (id: string) => `/api/v1/scanning-sessions/${id}`;
const RequirePracticeBodySchema = z.object({ requirePractice: RequirePracticeSchema });

export const trainingKeys = (sessionId: string) =>
  ['admin', 'scanning', 'training-setup', sessionId] as const;

/** Where each kit piece is printed from. The practice pack shares the Door guide route. */
export const PIECE_PATH: Record<KitPiece, string> = {
  door_guide: 'door-guide',
  practice_pack: 'door-guide',
  pocket_cards: 'pocket-cards',
  kiosk_card: 'lobby-card',
};
export const PIECE_FILE: Record<KitPiece, string> = {
  door_guide: 'door-guide.pdf',
  practice_pack: 'rehearsal-guide.pdf',
  pocket_cards: 'pocket-cards.pdf',
  kiosk_card: 'lobby-card.pdf',
};

export function useTrainingSetup(sessionId: string, enabled = true) {
  return useQuery({
    queryKey: trainingKeys(sessionId),
    enabled,
    queryFn: ({ signal }) =>
      api.get(`${BASE(sessionId)}/training-setup`, TrainingSetupStateSchema, { signal }),
  });
}

/** What the session can support, for the wizard's module switches and the Lobby card. */
export function useTrainingFacts(sessionId: string) {
  return useQuery({
    queryKey: [...trainingKeys(sessionId), 'facts'],
    queryFn: ({ signal }) =>
      api
        .get(
          `${BASE(sessionId)}/training-setup?facts=1`,
          TrainingSetupStateSchema.pick({ facts: true }),
          { signal },
        )
        .then((r): TrainingFacts | undefined => r.facts),
  });
}

export function useSaveTrainingSetup(sessionId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: TrainingSetupSave) =>
      api.put(`${BASE(sessionId)}/training-setup`, TrainingSetupStateSchema, body),
    onSuccess: (state) => client.setQueryData(trainingKeys(sessionId), state),
  });
}

export function useRequirePractice(sessionId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (requirePractice: z.infer<typeof RequirePracticeSchema>) =>
      api.put(`${BASE(sessionId)}/require-practice`, RequirePracticeBodySchema, {
        requirePractice,
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: sessionKeys.all }),
  });
}

/** One piece as a PDF. The request names that piece alone. */
export function renderPiece(sessionId: string, piece: KitPiece, request: KitPrintRequest) {
  return api.postBlob(`${BASE(sessionId)}/staff-kit/${PIECE_PATH[piece]}`, {
    ...request,
    pieces: [piece],
  });
}
