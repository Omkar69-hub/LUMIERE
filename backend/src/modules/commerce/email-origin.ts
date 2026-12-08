export function validateCommerceEmailOrigin(origin: string): URL {
  let base: URL;

  try {
    base = new URL(origin);
  } catch {
    throw new Error('Invalid commerce email origin');
  }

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
    throw new Error('Invalid commerce email origin');
  }

  return base;
}
