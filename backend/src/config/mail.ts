import nodemailer from 'nodemailer';
import {
  renderAuthEmail,
  type AuthEmailPurpose
} from '../modules/auth/email-template.js';

export type Mailer = (
  email: string,
  purpose: AuthEmailPurpose,
  url: string
) => Promise<void>;

type AuthMessage = ReturnType<typeof renderAuthEmail>;

type SendAuthMessage = (
  to: string,
  message: AuthMessage
) => Promise<readonly string[]>;

export function createAuthMailer(
  origin: string,
  send: SendAuthMessage
): Mailer {
  return async (to, purpose, url) => {
    const message = renderAuthEmail(purpose, url, origin);

    const accepted = await send(to, message);

    if (
      accepted.length !== 1 ||
      accepted[0].trim().toLowerCase() !==
        to.trim().toLowerCase()
    ) {
      throw new Error('Email provider acceptance not confirmed');
    }
  };
}

export function configuredMailer(
  origin: string
): Mailer | undefined {
  const {
    SMTP_HOST,
    SMTP_PORT,
    SMTP_USER,
    SMTP_PASS,
    SMTP_FROM
  } = process.env;

  if (
    !SMTP_HOST ||
    !SMTP_FROM ||
    !SMTP_USER ||
    !SMTP_PASS
  ) return;

  const port = Number(SMTP_PORT || 587);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid SMTP port');
  }

  const transport = nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    disableFileAccess: true,
    disableUrlAccess: true,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS
    }
  });

  return createAuthMailer(origin, async (to, message) => {
    const result = await transport.sendMail({
      from: SMTP_FROM,
      to: {
        address: to,
        name: ''
      },
      ...message
    });

    return result.accepted;
  });
}
