// Signing in with an OpenID Connect provider (Keycloak, Google, GitLab, …),
// linking such accounts and unlinking them. The browser goes to the
// provider and comes back to the server, which sends it on to `/` with
// `#oidc-error=…` or `#oidc-linked=…` for the page to show; the address the
// page had before going is kept in the session storage and put back.

import { request } from "./api";
import { apiFetch } from "./session.svelte";

const BASE = "api/v1"; // relative: CF Creator may be served under a path
const RETURN_KEY = "crossfire-creator-oidc-return";

export interface Provider {
  id: string;
  /** Shown on the buttons, e.g. "Keycloak". */
  name: string;
}

export interface IdentityInfo {
  id: number;
  provider: string;
  provider_name: string;
  /** The e-mail address the provider last reported. */
  email: string | null;
  created_at: string;
  last_used_at: string | null;
}

export interface MyIdentities {
  /** The providers this server can sign in with. */
  providers: Provider[];
  identities: IdentityInfo[];
  has_password: boolean;
  passkeys: number;
  /** The session may link or unlink accounts without confirming first. */
  fresh: boolean;
}

/** What the server sent the browser back with. */
export type OidcResult =
  { error: string } | { linked: string } | { signedIn: true } | null;

/** Reads `#oidc-signed-in=`, `#oidc-error=…` or `#oidc-linked=…`. */
export function parseOidcResult(hash: string): OidcResult {
  const m = /^#oidc-(error|linked|signed-in)=(.*)$/s.exec(hash);
  if (!m) return null;
  let value: string;
  try {
    value = decodeURIComponent(m[2]!.replace(/\+/g, " "));
  } catch {
    value = m[2]!;
  }
  if (m[1] === "signed-in") return { signedIn: true };
  if (m[1] === "error") return { error: value || "The sign-in failed." };
  return { linked: value };
}

/**
 * Called once at start-up: when the page came back from a provider, puts
 * the address it had before back and returns what happened.
 */
export function takeOidcResult(): OidcResult {
  const result = parseOidcResult(location.hash);
  if (!result) return null;
  let back = "";
  try {
    back = sessionStorage.getItem(RETURN_KEY) ?? "";
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
    // No storage: start at the file list.
  }
  history.replaceState(
    null,
    "",
    location.pathname + location.search + returnAddress(result, back),
  );
  return result;
}

/**
 * The address to come back to: the one kept before leaving, except that a
 * setup link is used up once signed in.
 */
export function returnAddress(result: OidcResult, kept: string): string {
  if (!kept.startsWith("#") || kept.startsWith("#oidc-")) return "";
  if (result && "signedIn" in result && kept.startsWith("#setup=")) return "";
  return kept;
}

/** Remembers the page's address and goes to the provider. */
function goTo(url: string) {
  try {
    sessionStorage.setItem(RETURN_KEY, location.hash);
  } catch {
    // Comes back to the file list instead.
  }
  location.assign(url);
}

function post(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

/** The providers to offer; none when the server has none (or is older). */
export async function oidcProviders(): Promise<Provider[]> {
  try {
    const res = await apiFetch(`${BASE}/auth/oidc`);
    return res.ok ? ((await res.json()) as Provider[]) : [];
  } catch {
    return [];
  }
}

/**
 * Signs in with a provider, or with `setupToken` finishes an invitation or
 * reset link with it. The page leaves for the provider.
 */
export async function signInWith(provider: string, setupToken?: string) {
  const body = setupToken ? { setup_token: setupToken } : {};
  const res = await request(
    `${BASE}/auth/oidc/${encodeURIComponent(provider)}`,
    post(body),
  );
  const { url } = (await res.json()) as { url: string };
  goTo(url);
}

/** Links an account at a provider to the signed-in user. */
export async function linkAccount(provider: string) {
  const res = await request(`${BASE}/me/identities`, post({ provider }));
  const { url } = (await res.json()) as { url: string };
  goTo(url);
}

export async function myIdentities(): Promise<MyIdentities> {
  return (await (
    await request(`${BASE}/me/identities`)
  ).json()) as MyIdentities;
}

export async function unlinkAccount(id: number) {
  await request(`${BASE}/me/identities/${id}`, { method: "DELETE" });
}

/** Unlinks all of a user's accounts (administrators). */
export async function clearUserIdentities(id: number) {
  await request(`${BASE}/users/${id}/identities`, { method: "DELETE" });
}
