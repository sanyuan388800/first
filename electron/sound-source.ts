import { pathToFileURL } from 'node:url';

export function isSupportedSoundSource(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const normalized = value.trim();
  if (!normalized || /[\r\n]/.test(normalized)) return false;
  if (/^https?:\/\//i.test(normalized)) {
    try {
      const url = new URL(normalized);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }
  const isAbsoluteWindowsPath =
    /^[A-Za-z]:\\/.test(normalized) || /^\\\\[^\\]+\\[^\\]+/.test(normalized);
  return (
    isAbsoluteWindowsPath &&
    /\.(wav|mp3|m4a|aac|ogg|oga|flac|opus|webm)$/i.test(normalized)
  );
}

export function toSoundUrl(source: string): string {
  return /^https?:\/\//i.test(source) ? source : pathToFileURL(source).href;
}
