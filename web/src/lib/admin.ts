// Accounts, sign-in and administration: users, groups, roles, grants, the
// permission checker and the audit log.

import { request } from "./api";
import {
  apiFetch,
  errorMessage,
  OLD_SERVER,
  session,
  type Me,
  type Permission,
} from "./session.svelte";

const BASE = "api/v1"; // relative: CF Creator may be served under a path

function send(method: string, body?: unknown): RequestInit {
  return body === undefined
    ? { method }
    : {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      };
}

async function getJson<T>(url: string): Promise<T> {
  return (await request(url)).json() as Promise<T>;
}

async function sendJson<T>(
  url: string,
  method: string,
  body?: unknown,
): Promise<T> {
  return (await request(url, send(method, body))).json() as Promise<T>;
}

// ── Signing in ──────────────────────────────────────────────────────────

/** Who is signed in, or `null`. */
export async function loadMe(): Promise<Me | null> {
  const res = await apiFetch(`${BASE}/auth/me`);
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(await errorMessage(res));
  // A server from before accounts answers with the web client's page.
  if (!res.headers.get("content-type")?.startsWith("application/json"))
    throw new Error(OLD_SERVER);
  return (await res.json()) as Me;
}

export async function login(name: string, password: string): Promise<Me> {
  const me = await sendJson<Me>(`${BASE}/auth/login`, "POST", {
    name,
    password,
  });
  session.me = me;
  session.expired = false;
  return me;
}

/** Sets the password from an invitation or reset link, and signs in. */
export async function setupAccount(token: string, password: string) {
  const me = await sendJson<Me>(`${BASE}/auth/setup`, "POST", {
    token,
    password,
  });
  session.me = me;
  session.expired = false;
  return me;
}

export async function changePassword(current: string, next: string) {
  session.me = await sendJson<Me>(`${BASE}/auth/password`, "POST", {
    current,
    new: next,
  });
}

/** The name and e-mail in the commit trailers that credit the user. */
export interface GitIdentity {
  git_name: string | null;
  git_email: string | null;
}

export async function getGitIdentity(): Promise<GitIdentity> {
  return (await request(`${BASE}/auth/git`)).json() as Promise<GitIdentity>;
}

/** Sets the signed-in user's git name and e-mail; blank clears them. */
export async function setGitIdentity(g: GitIdentity): Promise<GitIdentity> {
  return sendJson<GitIdentity>(`${BASE}/auth/git`, "PUT", g);
}

// ── Problems ────────────────────────────────────────────────────────────

/** An approved request whose commit failed. */
export interface StuckRequest {
  id: number;
  title: string;
  path: string;
  author: string;
  updated_at: string;
  /** What the last failed commit said. */
  reason: string | null;
}

/** A repository with commits not pushed, or whose fetch fails. */
export interface RepositoryProblem {
  name: string;
  unpushed?: number;
  fetch_error?: string;
}

export interface Problems {
  requests: StuckRequest[];
  repositories: RepositoryProblem[];
  count: number;
}

export async function getProblems(): Promise<Problems> {
  return (await request(`${BASE}/admin/problems`)).json() as Promise<Problems>;
}

/** Pushes a repository's branch now. */
export async function pushRepository(name: string): Promise<Problems> {
  return sendJson<Problems>(
    `${BASE}/repositories/${encodeURIComponent(name)}/push`,
    "POST",
    {},
  );
}

/** Fetches a repository's upstream now. */
export async function fetchRepository(name: string): Promise<void> {
  await request(
    `${BASE}/repositories/${encodeURIComponent(name)}/fetch`,
    send("POST"),
  );
}

export async function logout(): Promise<void> {
  await request(`${BASE}/auth/logout`, send("POST"));
  session.me = null;
}

/** The signed-in user's permissions on a path. */
export async function myPermissions(path: string): Promise<Permission[]> {
  const r = await getJson<{ permissions: Permission[] }>(
    `${BASE}/auth/permissions?${new URLSearchParams({ path })}`,
  );
  return r.permissions;
}

// ── Users ───────────────────────────────────────────────────────────────

export interface User {
  id: number;
  name: string;
  display_name: string;
  git_name: string | null;
  git_email: string | null;
  /** The e-mail was set by an administrator (or a sign-in provider), not
   * by the user: only such an address links a first sign-in. */
  git_email_trusted: boolean;
  is_admin: boolean;
  disabled: boolean;
  has_password: boolean;
  /** How many passkeys the user can sign in with. */
  passkeys: number;
  /** How many accounts at sign-in providers (OpenID Connect) are linked. */
  identities: number;
  /** How many API tokens the user has. */
  tokens: number;
  /** When an unused invitation or reset link stops working. */
  setup_expires_at: string | null;
  created_at: string;
  groups: number[];
}

export interface UserChange {
  name: string;
  display_name: string;
  git_name: string | null;
  git_email: string | null;
  is_admin: boolean;
  disabled: boolean;
  groups: number[];
}

/** The link a user follows to set their password. */
export function setupLink(token: string): string {
  return `${location.origin}${location.pathname}#setup=${token}`;
}

export const listUsers = () => getJson<User[]>(`${BASE}/users`);

export const createUser = (u: {
  name: string;
  display_name: string;
  is_admin: boolean;
  groups: number[];
}) => sendJson<{ user: User; setup_token: string }>(`${BASE}/users`, "POST", u);

export const updateUser = (id: number, u: UserChange) =>
  sendJson<User>(`${BASE}/users/${id}`, "PUT", u);

export async function deleteUser(id: number): Promise<void> {
  await request(`${BASE}/users/${id}`, send("DELETE"));
}

export const newSetupLink = (id: number) =>
  sendJson<{ user: User; setup_token: string }>(
    `${BASE}/users/${id}/setup-link`,
    "POST",
  );

export async function signOutEverywhere(id: number): Promise<void> {
  await request(`${BASE}/users/${id}/sign-out`, send("POST"));
}

// ── Groups ──────────────────────────────────────────────────────────────

export interface Group {
  id: number;
  name: string;
  description: string;
  /** `everyone`: holds every user, cannot be renamed or deleted. */
  builtin: boolean;
  members: number[];
}

export type GroupChange = Pick<Group, "name" | "description" | "members">;

export const listGroups = () => getJson<Group[]>(`${BASE}/groups`);
export const createGroup = (g: GroupChange) =>
  sendJson<Group>(`${BASE}/groups`, "POST", g);
export const updateGroup = (id: number, g: GroupChange) =>
  sendJson<Group>(`${BASE}/groups/${id}`, "PUT", g);
export async function deleteGroup(id: number): Promise<void> {
  await request(`${BASE}/groups/${id}`, send("DELETE"));
}

// ── Roles and grants ────────────────────────────────────────────────────

export type Effect = "allow" | "deny";

/** The kinds of file a rule can cover; a rule with none covers all. */
export const KINDS = [
  "map",
  "arch",
  "face",
  "treasure",
  "dialogue",
  "quest",
  "scene",
  "licence",
  "image",
  "text",
] as const;
export type FileKind = (typeof KINDS)[number];

export const kindsText = (kinds: FileKind[]): string =>
  kinds.length ? kinds.join(", ") : "all kinds";

export interface RoleRule {
  pattern: string;
  kinds: FileKind[];
  permissions: Permission[];
  effect: Effect;
}

export interface Role {
  id: number;
  name: string;
  description: string;
  rules: RoleRule[];
  users: number[];
  groups: number[];
}

export type RoleChange = Omit<Role, "id">;

export const listRoles = () => getJson<Role[]>(`${BASE}/roles`);
export const createRole = (r: RoleChange) =>
  sendJson<Role>(`${BASE}/roles`, "POST", r);
export const updateRole = (id: number, r: RoleChange) =>
  sendJson<Role>(`${BASE}/roles/${id}`, "PUT", r);
export async function deleteRole(id: number): Promise<void> {
  await request(`${BASE}/roles/${id}`, send("DELETE"));
}

export interface Grant {
  id: number;
  user_id: number | null;
  group_id: number | null;
  principal: string;
  pattern: string;
  kinds: FileKind[];
  permissions: Permission[];
  effect: Effect;
  created_by: string | null;
  created_at: string;
}

export const listGrants = () => getJson<Grant[]>(`${BASE}/grants`);
export const createGrant = (g: {
  user_id?: number;
  group_id?: number;
  pattern: string;
  kinds?: FileKind[];
  permissions: Permission[];
  effect: Effect;
}) => sendJson<Grant>(`${BASE}/grants`, "POST", g);
export async function deleteGrant(id: number): Promise<void> {
  await request(`${BASE}/grants/${id}`, send("DELETE"));
}

export interface Principal {
  id: number;
  name: string;
  display_name: string;
}

export const listPrincipals = () =>
  getJson<{ users: Principal[]; groups: Principal[] }>(`${BASE}/principals`);

// ── Checking access ─────────────────────────────────────────────────────

export interface Rule {
  id: number;
  source: "grant" | "role";
  role?: string;
  principal_kind: "user" | "group";
  principal: string;
  pattern: string;
  kinds: FileKind[];
  permissions: Permission[];
  allow: boolean;
}

export interface Decision {
  permission: Permission;
  allowed: boolean;
  admin: boolean;
  kind: FileKind;
  rule: Rule | null;
}

export interface Effective {
  user: string;
  path: string;
  /** What kind the path is for rights. */
  kind: FileKind;
  is_admin: boolean;
  disabled: boolean;
  decisions: Decision[];
}

export const effectivePermissions = (user: string, path: string) =>
  getJson<Effective>(
    `${BASE}/permissions/effective?${new URLSearchParams({ user, path })}`,
  );

// ── Audit log ───────────────────────────────────────────────────────────

export interface AuditEvent {
  id: number;
  at: string;
  actor: string | null;
  type: string;
  path: string | null;
  payload: Record<string, unknown>;
}

export function listEvents(q: {
  path?: string;
  actor?: string;
  before?: number;
  limit?: number;
}): Promise<AuditEvent[]> {
  const params = new URLSearchParams();
  if (q.path) params.set("path", q.path);
  if (q.actor) params.set("actor", q.actor);
  if (q.before !== undefined) params.set("before", String(q.before));
  if (q.limit !== undefined) params.set("limit", String(q.limit));
  return getJson<AuditEvent[]>(`${BASE}/events?${params}`);
}

/** Says in words why a rule applies to someone, for the checker. */
export function explainRule(r: Rule): string {
  const who = `${r.principal_kind} ${r.principal}`;
  const what = `${r.allow ? "allows" : "denies"} on ${r.pattern}${
    r.kinds.length ? ` (${r.kinds.join(", ")} only)` : ""
  }`;
  return r.source === "role"
    ? `role ${r.role} (assigned to ${who}) ${what}`
    : `grant #${r.id} to ${who} ${what}`;
}

// ── Where review is optional ────────────────────────────────────────────

/** A path pattern where users with `commit` may commit without review
 * (never maps). */
export interface OptionalReview {
  id: number;
  pattern: string;
  created_at: string;
}

export async function listOptionalReview(): Promise<OptionalReview[]> {
  return getJson<OptionalReview[]>(`${BASE}/review-optional`);
}

export async function addOptionalReview(
  pattern: string,
): Promise<OptionalReview> {
  return sendJson<OptionalReview>(`${BASE}/review-optional`, "POST", {
    pattern,
  });
}

export async function removeOptionalReview(id: number): Promise<void> {
  await request(`${BASE}/review-optional/${id}`, send("DELETE"));
}

// ── Announcements ───────────────────────────────────────────────────────

/** Tells every other user something; says how many were told. */
export async function announce(
  message: string,
  email: boolean,
): Promise<{ users: number }> {
  return sendJson<{ users: number }>(`${BASE}/notifications`, "POST", {
    message,
    email,
  });
}
