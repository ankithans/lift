// Protocol: OAuth 2.1 for MCP, https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization
import { ALL_SCOPES, DEFAULT_SCOPES } from './scopes';

export const MINUTE = 60_000;
export const CODE_TTL_MS = 5 * MINUTE;
export const REQUEST_TTL_MS = 10 * MINUTE;
export const ACCESS_TTL_MS = 60 * MINUTE;
export const REFRESH_TTL_MS = 30 * 24 * 60 * MINUTE;
// Protocol: OAuth 2.1 §4.3.1 reuse detection, softened so a client's quick retry doesn't end the grant.
export const REFRESH_REUSE_GRACE_MS = 2 * MINUTE;
export const METADATA_TTL_MS = 24 * 60 * MINUTE;

export const issuer = () => (process.env.SITE_URL ?? 'https://lift.ankithans.com').replace(/\/+$/, '');
export const mcpResource = () => `${issuer()}/mcp`;
export const resourceMetadataUrl = () => `${issuer()}/.well-known/oauth-protected-resource/mcp`;

export function authorizationServerMetadata() {
  const base = issuer();
  const methods = ['none', 'client_secret_post', 'client_secret_basic'];
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: methods,
    revocation_endpoint_auth_methods_supported: methods,
    scopes_supported: ALL_SCOPES,
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${base}/support`,
    op_policy_uri: `${base}/privacy`,
    op_tos_uri: `${base}/terms`,
  };
}

export function protectedResourceMetadata() {
  const base = issuer();
  return {
    resource: mcpResource(),
    authorization_servers: [base],
    scopes_supported: DEFAULT_SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'Lift',
    resource_documentation: `${base}/support`,
    resource_policy_uri: `${base}/privacy`,
    resource_tos_uri: `${base}/terms`,
  };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function parse(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

// Protocol: RFC 8707 §2 canonical form, lowercase scheme and host, no fragment or trailing slash.
export function canonicalResource(raw: string): string | null {
  const url = parse(raw.trim());
  if (!url || url.hash || (url.protocol !== 'https:' && url.protocol !== 'http:')) return null;
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}${url.search}`.toLowerCase();
}

export function audienceFor(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === '') return mcpResource();
  const given = canonicalResource(raw);
  if (!given) return null;
  return given === mcpResource().toLowerCase() || given === issuer().toLowerCase() ? mcpResource() : null;
}

export const isLoopback = (url: URL) => url.protocol === 'http:' && LOOPBACK.has(url.hostname);

export function redirectUriProblem(raw: string): string | null {
  const url = parse(raw);
  if (!url) return `${raw} is not a URL`;
  if (url.hash) return `${raw} has a fragment`;
  if (url.username || url.password) return `${raw} carries credentials`;
  if (url.protocol === 'https:' || isLoopback(url)) return null;
  return `${raw} must be https, or http on localhost`;
}

// Protocol: RFC 8252 §7.3, a loopback redirect URI matches on any port.
export function redirectMatches(registered: readonly string[], given: string): boolean {
  if (registered.includes(given)) return true;
  const url = parse(given);
  if (!url || !isLoopback(url)) return false;
  return registered.some((r) => {
    const reg = parse(r);
    return (
      !!reg &&
      isLoopback(reg) &&
      reg.hostname === url.hostname &&
      reg.pathname === url.pathname &&
      reg.search === url.search
    );
  });
}

export function metadataClientIdProblem(clientId: string): string | null {
  const url = parse(clientId);
  if (!url || url.protocol !== 'https:') return 'client_id must be an https URL';
  if (url.pathname === '/' || url.pathname === '') return 'client_id URL must have a path';
  if (url.hash || url.username || url.password || url.port) return 'client_id URL must be plain';
  const host = url.hostname;
  if (
    LOOPBACK.has(host) ||
    !host.includes('.') ||
    /^[\d.]+$/.test(host) ||
    host.includes(':') ||
    host.includes('[') ||
    /\.(local|internal|localhost|lan|home)$/.test(host)
  ) {
    return 'client_id URL must be on a public host';
  }
  return null;
}

export const isMetadataClientId = (clientId: string) => clientId.startsWith('https://');

const KNOWN_HOSTS: Record<string, string> = {
  'chatgpt.com': 'ChatGPT',
  'claude.ai': 'Claude',
  'claude.com': 'Claude',
};

export function knownApp(redirectUri: string): string | null {
  const url = parse(redirectUri);
  return url && url.protocol === 'https:' ? (KNOWN_HOSTS[url.hostname] ?? null) : null;
}

export const verifierOk = (v: string) => /^[A-Za-z0-9\-._~]{43,128}$/.test(v);
export const challengeOk = (c: string) => /^[A-Za-z0-9\-_]{43}$/.test(c);

export async function s256(verifier: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

// Protocol: RFC 9207, `iss` on every authorization response (ChatGPT's stable redirect needs it).
export function clientRedirect(redirectUri: string, params: Record<string, string | undefined>) {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
  url.searchParams.set('iss', issuer());
  return url.toString();
}

export function cleanText(raw: unknown, max: number) {
  if (typeof raw !== 'string') return '';
  const printable = [...raw].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('');
  return printable.replace(/\s+/g, ' ').trim().slice(0, max);
}
