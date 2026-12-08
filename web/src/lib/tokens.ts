// API tokens for sync agents and scripts: the signed-in user's own, and
// revoking all of a user's (administrators).

import { request } from "./api";
import type { Permission } from "./session.svelte";

const BASE = "api/v1"; // relative: cfedit may be served under a path

/** The permissions a token can have (never `grant`). */
export const TOKEN_PERMISSIONS: Permission[] = [
  "read",
  "edit",
  "submit",
  "review",
  "commit",
];

export interface ScopeRule {
  pattern: string;
  permissions: Permission[];
}

export interface TokenInfo {
  id: number;
  name: string;
  scope: ScopeRule[];
  created_at: string;
  /** `null`: until revoked. */
  expires_at: string | null;
  last_used_at: string | null;
}

export interface MyTokens {
  tokens: TokenInfo[];
  /** The session may make tokens without confirming first. */
  fresh: boolean;
  has_password: boolean;
  passkeys: number;
}

export async function myTokens(): Promise<MyTokens> {
  return (await (await request(`${BASE}/me/tokens`)).json()) as MyTokens;
}

/** Makes a token; the answer holds the token itself, shown only now. */
export async function createToken(
  name: string,
  scope: ScopeRule[],
  expiresDays: number | null,
): Promise<TokenInfo & { token: string }> {
  const res = await request(`${BASE}/me/tokens`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, scope, expires_days: expiresDays }),
  });
  return (await res.json()) as TokenInfo & { token: string };
}

export async function revokeToken(id: number) {
  await request(`${BASE}/me/tokens/${id}`, { method: "DELETE" });
}

/** Revokes all of a user's tokens (administrators). */
export async function clearUserTokens(id: number) {
  await request(`${BASE}/users/${id}/tokens`, { method: "DELETE" });
}

/** A scope written for people, e.g. "maps/**: read, edit". */
export function describeScope(scope: ScopeRule[]): string {
  return scope
    .map((r) => `${r.pattern}: ${r.permissions.join(", ")}`)
    .join("; ");
}
