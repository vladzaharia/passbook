import { ACCESS_REQUESTS_COPY as COPY } from '../../../shared/copy/access-requests.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';

export const notFound = () => new NotFoundError(COPY.notFound, 'ACCESS_REQUEST_NOT_FOUND');
export const notPending = () => new ConflictError(COPY.notPending, 'ACCESS_REQUEST_NOT_PENDING');
export const notDeclined = () => new ConflictError(COPY.notDeclined, 'ACCESS_REQUEST_NOT_DECLINED');
export const exists = () => new ConflictError(COPY.exists, 'ACCESS_REQUEST_EXISTS');
