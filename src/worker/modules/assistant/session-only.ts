import { ForbiddenError } from '../../platform/errors.ts';

export function sessionOnly(): ForbiddenError {
  return new ForbiddenError(
    'This needs a signed-in member. Keys can only start a run.',
    'AI_PRINCIPAL_UNSUPPORTED',
  );
}
