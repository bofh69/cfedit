// Sync profiles: what the user's own Crossfire server should hold, for the
// cfsync agent beside it (see the README's "Sync" section).

import { request } from "./api";

const BASE = "api/v1"; // relative: cfedit may be served under a path

export type Overlay = { kind: "copy" | "request"; id: number };

export interface SyncStatus {
  generation: number;
  changed: number;
  conflicts: string[];
  errors: string[];
  agent: string | null;
}

export interface SyncProfile {
  id: number;
  name: string;
  /** Path patterns of the files to sync. */
  include: string[];
  /** Commits pinned per repository; the others follow their branch. */
  pins: Record<string, string>;
  /** Copies and requests laid over git, in order. */
  overlays: Overlay[];
  generation: number;
  /** What the agent last reported, and when. */
  status: SyncStatus | null;
  status_at: string | null;
}

export type ProfileDraft = Pick<
  SyncProfile,
  "name" | "include" | "pins" | "overlays"
>;

export async function listProfiles(): Promise<SyncProfile[]> {
  return (await (
    await request(`${BASE}/sync/profiles`)
  ).json()) as SyncProfile[];
}

export async function saveProfile(
  draft: ProfileDraft,
  id?: number,
): Promise<SyncProfile> {
  const res = await request(
    id === undefined ? `${BASE}/sync/profiles` : `${BASE}/sync/profiles/${id}`,
    {
      method: id === undefined ? "POST" : "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(draft),
    },
  );
  return (await res.json()) as SyncProfile;
}

export async function deleteProfile(id: number) {
  await request(`${BASE}/sync/profiles/${id}`, { method: "DELETE" });
}

/** The manifest's current generation (building it if need be). */
export async function profileGeneration(id: number): Promise<number> {
  const m = (await (
    await request(`${BASE}/sync/profiles/${id}/manifest`)
  ).json()) as { generation: number };
  return m.generation;
}

/** How the agent stands, in words. */
export function describeStatus(p: SyncProfile, now = Date.now()): string {
  const s = p.status;
  if (!s || !p.status_at) return "No cfsync agent has reported yet.";
  const at = new Date(p.status_at);
  const minutes = Math.round((now - at.getTime()) / 60000);
  const when =
    minutes < 1
      ? "just now"
      : minutes < 120
        ? `${minutes} minute${minutes === 1 ? "" : "s"} ago`
        : at.toLocaleString();
  const who = s.agent ? ` on ${s.agent}` : "";
  const problems = [
    s.conflicts.length
      ? `${s.conflicts.length} conflict${s.conflicts.length === 1 ? "" : "s"}`
      : "",
    s.errors.length
      ? `${s.errors.length} error${s.errors.length === 1 ? "" : "s"}`
      : "",
  ]
    .filter(Boolean)
    .join(", ");
  const state =
    s.generation >= p.generation
      ? "In sync"
      : `Behind (at ${s.generation} of ${p.generation})`;
  return `${state}${who}, ${when}${problems ? `; ${problems}` : ""}.`;
}

/** Where a profile's files are downloaded, in a `.tar.gz`. */
export function exportUrl(id: number): string {
  return `${BASE}/sync/profiles/${id}/export`;
}

/** The command that sets cfsync up for a profile. */
export function setupCommand(origin: string, id: number, token = true): string {
  return (
    `${token ? "CFSYNC_TOKEN=<API token> " : ""}cfsync init --server ${origin} ` +
    `--profile ${id} --datadir /usr/share/crossfire --confdir /etc/crossfire`
  );
}

/** Pins from "repository commit" lines. */
export function parsePins(text: string): Record<string, string> {
  const pins: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const [repo, commit] = line.trim().split(/\s+/);
    if (repo && commit) pins[repo] = commit;
  }
  return pins;
}

export function formatPins(pins: Record<string, string>): string {
  return Object.entries(pins)
    .map(([r, c]) => `${r} ${c}`)
    .join("\n");
}

/** Whether a profile lays this copy or request over git. */
export function lays(p: SyncProfile, o: Overlay): boolean {
  return p.overlays.some((x) => x.kind === o.kind && x.id === o.id);
}

/** A profile's fields with an overlay added at the end, or taken off. */
export function withOverlay(
  p: SyncProfile,
  o: Overlay,
  on: boolean,
): ProfileDraft {
  const rest = p.overlays.filter((x) => !(x.kind === o.kind && x.id === o.id));
  return {
    name: p.name,
    include: p.include,
    pins: p.pins,
    overlays: on ? [...rest, o] : rest,
  };
}

/** The profile made for a first push to a test server. */
export function firstProfile(o: Overlay): ProfileDraft {
  return {
    name: "Test server",
    include: ["maps/**", "arch/**"],
    pins: {},
    overlays: [o],
  };
}
