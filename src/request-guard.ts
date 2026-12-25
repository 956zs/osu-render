import { isIP } from 'node:net';
import type { IncomingHttpHeaders } from 'node:http';

/** True for this service's own page and for programs such as curl, false for the page of another site. */
export function isOwnRequest(headers: IncomingHttpHeaders): boolean {
  const site = headers['sec-fetch-site'];
  if (site !== undefined) return site === 'same-origin' || site === 'none';
  // Browsers leave Sec-Fetch-Site out on plain http addresses of the local network.
  if (headers.origin === undefined) return true;
  try { return new URL(headers.origin).host === headers.host?.toLowerCase(); } catch { return false; }
}

/** True when a Host header names an IP address, this machine or the local network, or the name in HOST. */
export function isLocalHost(host: string | undefined, listenHost: string): boolean {
  if (host === undefined) return true; // HTTP/1.0 programs; browsers always send it
  let name: string;
  try { name = new URL(`http://${host}`).hostname.replace(/^\[|\]$|\.$/g, ''); } catch { return false; }
  return isIP(name) !== 0 || !name.includes('.') || /\.local(?:host)?$/.test(name) || name === listenHost.toLowerCase();
}
