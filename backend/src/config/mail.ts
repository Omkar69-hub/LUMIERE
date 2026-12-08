import {
  renderAuthEmail,
  type AuthEmailPurpose
} from '../modules/auth/email-template.js';

import {
  configuredEmailSender,
  assertAcceptedRecipient,
  type SendEmail
} from './smtp.js';

export type Mailer = (
  email: string,
  purpose: AuthEmailPurpose,
  url: string
) => Promise<void>;

export function createAuthMailer(
  origin: string,
  send: SendEmail
): Mailer {
  return async (to, purpose, url) => {
    const message = renderAuthEmail(purpose, url, origin);
    const accepted = await send(to, message);
    assertAcceptedRecipient(to, accepted);
  };
}

export function configuredMailer(
  origin: string
): Mailer | undefined {
  const send = configuredEmailSender();

  return send ? createAuthMailer(origin, send) : undefined;
}
