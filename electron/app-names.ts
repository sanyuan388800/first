export function normalizeWatchedAppName(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return /\.exe$/i.test(trimmed) ? trimmed : `${trimmed}.exe`;
}

export function normalizeWatchedApps(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const normalized = normalizeWatchedAppName(value);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result;
}
