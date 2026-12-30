export function normalizeSupabaseProjectUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  try {
    const url = new URL(trimmed);
    const pathname = url.pathname.replace(/\/+$/, '');
    if (pathname === '' || pathname === '/rest/v1') {
      return url.origin;
    }
  } catch {
    return trimmed;
  }

  return trimmed;
}
