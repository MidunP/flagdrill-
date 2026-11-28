const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, '$1[REDACTED]'],
  [/\b(Token\s+)[A-Za-z0-9._~+/=-]{6,}/gi, '$1[REDACTED]'],
  [/\bser\.[A-Za-z0-9_-]{6,}/g, 'ser.[REDACTED]'],
];

/**
 * Redacts common token and Flagsmith server-key patterns from strings
 * before persisting run evidence or rendering reports.
 */
export function redactSecretString(value: string): string {
  let out = value;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/**
 * Recursively clones plain JSON-compatible structures while redacting
 * embedded credential/token patterns from string fields.
 */
export function redactSecrets<T>(value: T): T {
  if (typeof value === 'string') {
    return redactSecretString(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item)) as T;
  }
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactSecrets(v);
    }
    return out as T;
  }
  return value;
}
