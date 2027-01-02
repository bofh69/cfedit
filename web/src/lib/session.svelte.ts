// Who is signed in, and the fetch every API call goes through: it sends
// the session's CSRF token with every change, and notices when the server
// says the session has ended.

export type Permission =
  "read" | "edit" | "submit" | "review" | "commit" | "grant";

export const PERMISSIONS: Permission[] = [
  "read",
  "edit",
  "submit",
  "review",
  "commit",
  "grant",
];

export interface Me {
  id: number;
  name: string;
  display_name: string;
  is_admin: boolean;
  /** Sent back in `X-CSRF-Token` with every change. */
  csrf: string | null;
  /** The server runs without accounts. */
  single_user: boolean;
  /** May change some grants (shows the grants screen). */
  can_grant: boolean;
  /** Has a password (or signs in with passkeys only). */
  has_password: boolean;
}

/** Said when the server answers like an older Crossfire Creator than this page. */
export const OLD_SERVER =
  "The server does not know this request. It is probably an older crossfire-creator-server than this page: restart it with the new build.";

/**
 * A readable message for a failed API response: the server's own
 * `{"error": ...}` when it sent one, otherwise what the status means.
 */
export async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.clone().json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error) return body.error;
  } catch {
    // Not JSON; explain the status instead.
  }
  if (res.status === 404 || res.status === 405) return OLD_SERVER;
  if (res.status === 401) return "Sign in first.";
  if (res.status === 429)
    return "Too many attempts from your address. Wait a minute and try again.";
  if (res.status === 502 || res.status === 503 || res.status === 504)
    return `crossfire-creator-server is not answering (${res.status}). Is it running?`;
  return `The server failed: ${res.status} ${res.statusText}`.trim();
}

export const session = $state({
  /** `null` when nobody is signed in. */
  me: null as Me | null,
  /** Whether the first check of who is signed in has finished. */
  ready: false,
  /** Set when a session ended while the page was open. */
  expired: false,
  /** Why the page could not find out who is signed in. */
  error: null as string | null,
});

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/** `fetch` for the API: adds the CSRF token, and signs out on a 401. */
export async function apiFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  const csrf = session.me?.csrf;
  if (!SAFE.has(method) && csrf) headers.set("X-CSRF-Token", csrf);
  let res: Response;
  try {
    res = await fetch(input, { ...init, headers });
  } catch {
    throw new Error(
      "Cannot reach the server. Check that crossfire-creator-server is running and try again.",
    );
  }
  if (res.status === 401 && session.me && !input.includes("/auth/login")) {
    session.me = null;
    session.expired = true;
  }
  return res;
}
