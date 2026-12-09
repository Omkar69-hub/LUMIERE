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

export function authEmailDeliveryAllowed(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const enabled = env.AUTH_EMAIL_PRODUCTION_ENABLED;

  if (
    enabled !== undefined &&
    enabled !== 'true' &&
    enabled !== 'false'
  ) {
    throw new Error('Invalid authentication email activation setting');
  }

  if (enabled === 'true' && env.NODE_ENV !== 'production') {
    throw new Error('Production authentication email activation requires production environment');
  }

  if (env.NODE_ENV === 'production') {
    return enabled === 'true';
  }

  return env.NODE_ENV === 'development' ||
    env.NODE_ENV === 'test';
}

export function configuredMailer(
  origin: string,
  env: NodeJS.ProcessEnv = process.env
): Mailer | undefined {
  if (!authEmailDeliveryAllowed(env)) {
    return undefined;
  }

  if (env.NODE_ENV === 'production') {
    const required = [
      'SMTP_HOST',
      'SMTP_USER',
      'SMTP_PASS',
      'SMTP_FROM'
    ];

    if (required.some(key => !env[key]?.trim())) {
      throw new Error('Production authentication email requires complete SMTP configuration');
    }
  }

  const send = configuredEmailSender(env);

  return send ? createAuthMailer(origin, send) : undefined;
}
