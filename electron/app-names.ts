export function normalizeWatchedAppName(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return '';
  return normalized.endsWith('.exe') ? normalized : `${normalized}.exe`;
}

export function normalizeWatchedApps(values: string[]): string[] {
  return [...new Set(values.map(normalizeWatchedAppName).filter(Boolean))];
}
