export type AuthEmailPurpose = 'VERIFY_EMAIL' | 'RESET_PASSWORD';

const copy = {
  VERIFY_EMAIL: {
    subject: 'Verify your LUMIÈRE account',
    category: 'ACCOUNT VERIFICATION',
    heading: 'Welcome to LUMIÈRE.',
    detail: 'Thank you for creating your account. Please verify your email address to continue.',
    button: 'VERIFY MY EMAIL',
    path: '/verify-email',
    expiry: '24 hours'
  },
  RESET_PASSWORD: {
    subject: 'Reset your LUMIÈRE password',
    category: 'ACCOUNT SECURITY',
    heading: 'Reset your password.',
    detail: 'We received a request to reset your account password. Use the secure link below to continue.',
    button: 'RESET PASSWORD',
    path: '/reset-password',
    expiry: '30 minutes'
  }
} as const;

const escape = (value: string) =>
  value.replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]!));

function secureLink(
  purpose: AuthEmailPurpose,
  value: string,
  origin: string
) {
  const base = new URL(origin);
  const local = ['localhost', '127.0.0.1', '[::1]']
    .includes(base.hostname);

  if (
    base.origin !== origin ||
    base.username ||
    base.password ||
    (
      base.protocol !== 'https:' &&
      !(base.protocol === 'http:' && local)
    )
  ) {
    throw new Error('Invalid authentication email origin');
  }

  const link = new URL(value);

  if (
    link.origin !== base.origin ||
    link.username ||
    link.password ||
    link.pathname !== copy[purpose].path ||
    link.search ||
    !/^#token=[A-Za-z0-9_-]{43}$/.test(link.hash) ||
    value !== origin + copy[purpose].path + link.hash
  ) {
    throw new Error('Invalid authentication email link');
  }

  return link.href;
}

export function renderAuthEmail(
  purpose: AuthEmailPurpose,
  url: string,
  origin: string
) {
  const content = copy[purpose];
  const link = secureLink(purpose, url, origin);

  const expiry =
    'This link expires in ' + content.expiry +
    ' and can only be used once.';

  const warning =
    'If you did not request this email, you can ignore it.';

  const text = [
    'LUMIÈRE',
    content.heading,
    content.detail,
    link,
    expiry,
    warning,
    'LUMIÈRE Customer Care'
  ].join('\n\n');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(content.subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f5f1ea;color:#171717">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr>
<td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"
style="max-width:600px;background:#ffffff;border:1px solid #ded6c9">
<tr>
<td align="center" style="padding:32px 20px;background:#f5f1ea">
<div style="font:28px Georgia,serif;letter-spacing:5px">LUMIÈRE</div>
<p style="font:10px Arial,sans-serif;letter-spacing:2px;color:#625e58">
A QUIETER KIND OF LUXURY
</p>
</td>
</tr>
<tr>
<td style="padding:32px 24px;font:15px/1.65 Arial,sans-serif">
<p style="color:#786247;font-size:11px;letter-spacing:2px">
${escape(content.category)}
</p>
<h1 style="font:30px Georgia,serif">
${escape(content.heading)}
</h1>
<p>${escape(content.detail)}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr>
<td align="center" bgcolor="#171717">
<a href="${escape(link)}"
style="display:block;padding:16px;color:#ffffff;text-decoration:none;
font-size:12px;font-weight:bold;letter-spacing:2px">
${escape(content.button)}
</a>
</td>
</tr>
</table>
<p style="font-size:13px;color:#625e58">
${escape(expiry)}
</p>
<hr style="border:0;border-top:1px solid #ded6c9">
<p style="font-size:13px;color:#625e58">
${escape(warning)}
</p>
</td>
</tr>
<tr>
<td align="center" style="padding:24px;background:#f5f1ea;
font:12px Arial,sans-serif;color:#625e58">
LUMIÈRE · Customer Care<br><br>
Account security notification
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>`;

  return {
    subject: content.subject,
    text,
    html
  };
}
