/**
 * The form an email address is stored and compared in, or null when it is not one this app accepts.
 * Only printable ASCII: lowercasing other letters can turn one address into another ('K', the Kelvin
 * sign, becomes 'k'), and PostgreSQL and JavaScript do not always agree on it.
 */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[\x21-\x7e]+$/.test(value.trim()) && /^[^@]+@[^@]+$/.test(email) ? email : null;
}
