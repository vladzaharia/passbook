/** The sign-up policy keys and counts Polaris ID reports. Never a mail host, address or password. */
export interface SignupFacts {
  allowUserSignups: 'disabled' | 'withToken' | 'open';
  emailVerification: 'disabled' | 'optional' | 'required';
  requireUserEmail: boolean;
  emailsVerified: boolean;
  defaultGroups: number;
  /** Mail is set up: a host and a from address are present. */
  mail: boolean;
}
/** The PassBook client as the page shows it. */
export interface ClientFacts {
  name: string;
  id: string;
  restricted: boolean;
  /** Registry roles whose group the client allows. */
  allowedRoles: string[];
  logo: boolean;
  callbacks: number;
}
