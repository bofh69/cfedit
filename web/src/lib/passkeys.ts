// Passkeys (WebAuthn): signing in with one, registering them, finishing an
// invitation with one, and managing them. The server sends the options as
// JSON with base64url fields; the browser API wants ArrayBuffers, and its
// answers go back as JSON again.

import { request } from "./api";
import { apiFetch, errorMessage, session, type Me } from "./session.svelte";

const BASE = "api/v1"; // relative: CF Creator may be served under a path

export interface PasskeyInfo {
  id: number;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export interface MyPasskeys {
  /** Whether the server can use passkeys at all. */
  enabled: boolean;
  has_password: boolean;
  /** The session may add or remove passkeys without confirming first. */
  fresh: boolean;
  passkeys: PasskeyInfo[];
}

interface Challenge {
  challenge_id: string;
  options: { publicKey: Record<string, unknown> };
}

/** Whether this browser can use passkeys at all. */
export function browserSupportsPasskeys(): boolean {
  return (
    typeof window !== "undefined" &&
    "PublicKeyCredential" in window &&
    !!navigator.credentials
  );
}

/** Whether the browser offers passkeys in the user name's autofill. */
export async function autofillSupported(): Promise<boolean> {
  if (!browserSupportsPasskeys()) return false;
  const pkc = PublicKeyCredential as unknown as {
    isConditionalMediationAvailable?: () => Promise<boolean>;
  };
  try {
    return (await pkc.isConditionalMediationAvailable?.()) ?? false;
  } catch {
    return false;
  }
}

function fromB64(s: string): ArrayBuffer {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

function toB64(buf: ArrayBuffer | null): string | null {
  if (!buf) return null;
  let bin = "";
  for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

type Descriptor = { id: string } & Record<string, unknown>;

function descriptors(list: unknown) {
  return (list as Descriptor[] | undefined)?.map((d) => ({
    ...d,
    id: fromB64(d.id),
  })) as PublicKeyCredentialDescriptor[] | undefined;
}

function creationOptions(o: Challenge["options"]): CredentialCreationOptions {
  const pk = o.publicKey;
  const user = pk.user as { id: string; name: string; displayName: string };
  return {
    publicKey: {
      ...(pk as unknown as PublicKeyCredentialCreationOptions),
      challenge: fromB64(pk.challenge as string),
      user: { ...user, id: fromB64(user.id) },
      excludeCredentials: descriptors(pk.excludeCredentials),
    },
  };
}

function requestOptions(
  o: Challenge["options"],
): PublicKeyCredentialRequestOptions {
  const pk = o.publicKey;
  return {
    ...(pk as unknown as PublicKeyCredentialRequestOptions),
    challenge: fromB64(pk.challenge as string),
    allowCredentials: descriptors(pk.allowCredentials),
  };
}

/** Turns the browser's "cancelled" and "not allowed" into `null`. */
function cancelled(e: unknown): boolean {
  const name = (e as { name?: string }).name;
  return name === "NotAllowedError" || name === "AbortError";
}

function explain(e: unknown): Error {
  const name = (e as { name?: string }).name;
  if (name === "InvalidStateError")
    return new Error("This passkey is already registered here.");
  if (name === "SecurityError")
    return new Error(
      "The browser refused: passkeys work only at the address set as public_url (over HTTPS, or on localhost).",
    );
  if (name === "NotSupportedError")
    return new Error(
      "This device cannot make a passkey that signs in without a user name.",
    );
  return e instanceof Error ? e : new Error(String(e));
}

async function createCredential(c: Challenge): Promise<unknown | null> {
  let cred: PublicKeyCredential | null;
  try {
    cred = (await navigator.credentials.create(
      creationOptions(c.options),
    )) as PublicKeyCredential | null;
  } catch (e) {
    if (cancelled(e)) return null;
    throw explain(e);
  }
  if (!cred) return null;
  const r = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: toB64(cred.rawId),
    type: cred.type,
    response: {
      attestationObject: toB64(r.attestationObject),
      clientDataJSON: toB64(r.clientDataJSON),
      transports: r.getTransports?.(),
    },
    extensions: cred.getClientExtensionResults(),
  };
}

async function getCredential(
  c: Challenge,
  signal?: AbortSignal,
  autofill = false,
): Promise<unknown | null> {
  let cred: PublicKeyCredential | null;
  try {
    cred = (await navigator.credentials.get({
      publicKey: requestOptions(c.options),
      signal,
      ...(autofill
        ? { mediation: "conditional" as CredentialMediationRequirement }
        : {}),
    })) as PublicKeyCredential | null;
  } catch (e) {
    if (cancelled(e)) return null;
    throw explain(e);
  }
  if (!cred) return null;
  const r = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: toB64(cred.rawId),
    type: cred.type,
    response: {
      authenticatorData: toB64(r.authenticatorData),
      clientDataJSON: toB64(r.clientDataJSON),
      signature: toB64(r.signature),
      userHandle: toB64(r.userHandle),
    },
    extensions: cred.getClientExtensionResults(),
  };
}

function post(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

/**
 * A passkey sign-in challenge, or `null` when the server has passkeys
 * turned off.
 */
export async function signInChallenge(): Promise<Challenge | null> {
  const res = await apiFetch(`${BASE}/auth/passkey/options`, post({}));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await errorMessage(res));
  return (await res.json()) as Challenge;
}

/**
 * Signs in with a passkey. With `autofill`, waits for the user to pick a
 * passkey from the user name's suggestions until `signal` aborts. Returns
 * `null` when the user cancelled.
 */
export async function signInWithPasskey(
  challenge: Challenge,
  opts: { signal?: AbortSignal; autofill?: boolean } = {},
): Promise<Me | null> {
  const credential = await getCredential(challenge, opts.signal, opts.autofill);
  if (!credential) return null;
  const res = await request(
    `${BASE}/auth/passkey/login`,
    post({ challenge_id: challenge.challenge_id, credential }),
  );
  const me = (await res.json()) as Me;
  session.me = me;
  session.expired = false;
  return me;
}

/** A name for a new passkey, from the device it is made on. */
export function defaultPasskeyName(): string {
  const ua = navigator.userAgent;
  const device = /iPhone|iPad/.test(ua)
    ? "iPhone"
    : /Android/.test(ua)
      ? "Android"
      : /Mac/.test(ua)
        ? "Mac"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "Device";
  return `${device} passkey`;
}

/**
 * Finishes an invitation or reset link by registering a passkey, and signs
 * in. Returns `null` when the user cancelled.
 */
export async function setupWithPasskey(
  token: string,
  name: string,
): Promise<Me | null> {
  const c = (await (
    await request(`${BASE}/auth/setup/passkey/options`, post({ token }))
  ).json()) as Challenge;
  const credential = await createCredential(c);
  if (!credential) return null;
  const res = await request(
    `${BASE}/auth/setup/passkey`,
    post({ token, challenge_id: c.challenge_id, credential, name }),
  );
  const me = (await res.json()) as Me;
  session.me = me;
  session.expired = false;
  return me;
}

export async function myPasskeys(): Promise<MyPasskeys> {
  return (await (await request(`${BASE}/me/passkeys`)).json()) as MyPasskeys;
}

/** Registers a passkey for the signed-in user; `null` when cancelled. */
export async function addPasskey(name: string): Promise<PasskeyInfo | null> {
  const c = (await (
    await request(`${BASE}/me/passkeys/options`, post({}))
  ).json()) as Challenge;
  const credential = await createCredential(c);
  if (!credential) return null;
  const res = await request(
    `${BASE}/me/passkeys`,
    post({ challenge_id: c.challenge_id, credential, name }),
  );
  return (await res.json()) as PasskeyInfo;
}

export async function renamePasskey(id: number, name: string) {
  await request(`${BASE}/me/passkeys/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export async function removePasskey(id: number) {
  await request(`${BASE}/me/passkeys/${id}`, { method: "DELETE" });
}

/** Confirms the password, so the session may change passkeys for a while. */
export async function confirmPassword(password: string) {
  await request(`${BASE}/auth/confirm`, post({ password }));
}

export async function removePassword() {
  await request(`${BASE}/auth/password`, { method: "DELETE" });
  if (session.me) session.me.has_password = false;
}

/** Administrators: removes all of a user's passkeys. */
export async function clearUserPasskeys(id: number) {
  await request(`${BASE}/users/${id}/passkeys`, { method: "DELETE" });
}
