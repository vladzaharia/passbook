import { IdParamSchema, OkSchema } from '../../../shared/contracts/index.ts';
import {
  AdmissionApprovalSchema,
  AdmissionConfirmationSchema,
  AdmissionPreviewResultSchema,
  AdmissionPreviewSchema,
  GuestCodeSchema,
  GuestInvitationSchema,
  GuestInviteSchema,
  GuestOptionsSchema,
  GuestResultSchema,
  GuestStatusSchema,
  PartyOptionsSchema,
} from '../../../shared/contracts/scan-parties.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { PROFILE_WRITE, profileSession } from '../people/profile-session.ts';
import { guestTicketOptions, invitationStatus, inviteGuest } from '../scan/party-invites.ts';
import {
  availableAdmissions,
  cancelAdmission,
  confirmAdmission,
  previewAdmission,
} from '../scan/party-preselection.ts';

export const admissionPreselectionRoutes = createRouter();
admissionPreselectionRoutes.use('*', limitBody(4096));
register(
  admissionPreselectionRoutes,
  'me',
  {
    method: 'get',
    path: '/',
    auth: PROFILE_WRITE,
    summary: 'Choose a Test admission',
    response: PartyOptionsSchema,
  },
  async (c) => {
    c.header('cache-control', 'private, no-store');
    return c.json(await availableAdmissions(serviceContext(c), profileSession(c)));
  },
);
register(
  admissionPreselectionRoutes,
  'me',
  {
    method: 'post',
    path: '/preview',
    auth: PROFILE_WRITE,
    summary: 'Review a private admission plan',
    body: AdmissionPreviewSchema,
    response: AdmissionPreviewResultSchema,
  },
  async (c) => {
    c.header('cache-control', 'private, no-store');
    return c.json(
      await previewAdmission(serviceContext(c), profileSession(c), c.req.valid('json')),
    );
  },
);
register(
  admissionPreselectionRoutes,
  'me',
  {
    method: 'post',
    path: '/',
    auth: PROFILE_WRITE,
    summary: 'Approve the exact participant and their entry',
    body: AdmissionConfirmationSchema,
    response: AdmissionApprovalSchema,
  },
  async (c) => {
    c.header('cache-control', 'private, no-store');
    return c.json(
      await confirmAdmission(serviceContext(c), profileSession(c), c.req.valid('json')),
    );
  },
);
register(
  admissionPreselectionRoutes,
  'me',
  {
    method: 'delete',
    path: '/{id}',
    auth: PROFILE_WRITE,
    summary: 'Cancel an unused admission approval',
    params: IdParamSchema,
    response: OkSchema,
  },
  async (c) => {
    c.header('cache-control', 'private, no-store');
    return c.json(
      await cancelAdmission(serviceContext(c), profileSession(c), c.req.valid('param').id),
    );
  },
);

register(
  admissionPreselectionRoutes,
  'me',
  {
    method: 'post',
    path: '/invite',
    auth: PROFILE_WRITE,
    summary: 'Create a one-use guest ticket invitation',
    body: GuestInviteSchema,
    response: GuestInvitationSchema,
  },
  async (c) => {
    c.header('cache-control', 'private, no-store');
    return c.json(await inviteGuest(serviceContext(c), profileSession(c), c.req.valid('json')));
  },
);

register(
  admissionPreselectionRoutes,
  'me',
  {
    method: 'post',
    path: '/guest-options',
    auth: PROFILE_WRITE,
    summary: 'Review your held tickets for an invitation',
    body: GuestCodeSchema,
    response: GuestOptionsSchema,
  },
  async (c) => {
    c.header('cache-control', 'private, no-store');
    return c.json(
      await guestTicketOptions(serviceContext(c), profileSession(c), c.req.valid('json').code),
    );
  },
);

register(
  admissionPreselectionRoutes,
  'me',
  {
    method: 'post',
    path: '/invite-status',
    auth: PROFILE_WRITE,
    summary: 'Check one guest approval',
    body: GuestStatusSchema,
    response: GuestResultSchema,
  },
  async (c) => {
    c.header('cache-control', 'private, no-store');
    return c.json(
      await invitationStatus(serviceContext(c), profileSession(c), c.req.valid('json').id),
    );
  },
);
