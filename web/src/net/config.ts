export function getApiBaseUrl(): string {
  const envUrl = import.meta.env.VITE_API_BASE_URL;
  if (typeof envUrl === 'string' && envUrl.trim().length > 0) {
    return envUrl.replace(/\/+$/, '');
  }
  return '';
}

export function buildWsUrl(ticket: string, apiBaseUrl = getApiBaseUrl()): string {
  const base = apiBaseUrl || window.location.origin;
  const parsed = new URL(base);
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  parsed.pathname = '/ws';
  parsed.search = '';
  parsed.searchParams.set('ticket', ticket);
  return parsed.toString();
}
