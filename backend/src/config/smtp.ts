import nodemailer from 'nodemailer';

export type EmailMessage = {
  subject: string;
  text: string;
  html: string;
};

export type SendEmail = (
  to: string,
  message: EmailMessage
) => Promise<readonly string[]>;

export function readSmtpConfiguration(
  env: NodeJS.ProcessEnv = process.env
) {
  const {
    SMTP_HOST,
    SMTP_PORT,
    SMTP_USER,
    SMTP_PASS,
    SMTP_FROM
  } = env;

  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !SMTP_FROM) {
    return undefined;
  }

  const port = Number(SMTP_PORT || 587);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid SMTP port');
  }

  return {
    from: SMTP_FROM,
    options: {
      host: SMTP_HOST,
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
      disableFileAccess: true,
      disableUrlAccess: true,
      tls: {rejectUnauthorized: true},
      auth: {
        user: SMTP_USER,
        pass: SMTP_PASS
      }
    }
  };
}

export function assertAcceptedRecipient(
  to: string,
  accepted: readonly string[]
): void {
  if (
    accepted.length !== 1 ||
    accepted[0].trim().toLowerCase() !==
      to.trim().toLowerCase()
  ) {
    throw new Error('Email provider acceptance not confirmed');
  }
}

export function configuredEmailSender(
  env: NodeJS.ProcessEnv = process.env
): SendEmail | undefined {
  const config = readSmtpConfiguration(env);

  if (!config) return undefined;

  const transport = nodemailer.createTransport(config.options);

  return async (to, message) => {
    const result = await transport.sendMail({
      from: config.from,
      to: {address: to, name: ''},
      subject: message.subject,
      text: message.text,
      html: message.html
    });

    return result.accepted;
  };
}
