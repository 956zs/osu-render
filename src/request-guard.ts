import type { IncomingHttpHeaders } from 'node:http';

/** True for this service's own page and for programs such as curl, false for the page of another site. */
export function isOwnRequest(headers: IncomingHttpHeaders): boolean {
  const site = headers['sec-fetch-site'];
  if (site !== undefined) return site === 'same-origin' || site === 'none';
  // Browsers leave Sec-Fetch-Site out on plain http addresses of the local network.
  if (headers.origin === undefined) return true;
  try { return new URL(headers.origin).host === headers.host?.toLowerCase(); } catch { return false; }
}
