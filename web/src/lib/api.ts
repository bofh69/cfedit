// Typed access to the cfedit-server API (read-only for now).

export interface FileEntry {
  path: string;
  kind: "arch" | "image" | "arch_data" | "script" | "text";
}

export interface FileList {
  files: FileEntry[];
  truncated: boolean;
}

export interface HistoryEntry {
  commit: string;
  author: string;
  date: string;
  subject: string;
}

export interface ObjectView {
  arch: string;
  x: number;
  y: number;
  attrs: [string, string][];
  msg?: string;
  inventory?: ObjectView[];
}

export interface MapView {
  name: string | null;
  width: number;
  height: number;
  header: [string, string][];
  msg?: string;
  objects: ObjectView[];
}

const BASE = "/api/v1";

/** Encodes each path segment, keeping the slashes. */
export function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

async function request(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // Not JSON; keep the status text.
    }
    throw new Error(message);
  }
  return res;
}

export async function listFiles(q: string): Promise<FileList> {
  const params = new URLSearchParams({ q, limit: "2000" });
  return (await request(`${BASE}/files?${params}`)).json() as Promise<FileList>;
}

export async function fileText(path: string): Promise<string> {
  return (await request(`${BASE}/content/${encodePath(path)}`)).text();
}

export function contentUrl(path: string): string {
  return `${BASE}/content/${encodePath(path)}`;
}

export async function fileHistory(path: string): Promise<HistoryEntry[]> {
  return (
    await request(`${BASE}/history/${encodePath(path)}?limit=20`)
  ).json() as Promise<HistoryEntry[]>;
}

export async function mapView(path: string): Promise<MapView> {
  return (
    await request(`${BASE}/map/${encodePath(path)}`)
  ).json() as Promise<MapView>;
}
