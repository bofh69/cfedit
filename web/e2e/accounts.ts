// Helpers for tests against the e2e server with accounts (see
// e2e/server.mjs): its address, an administrator's API session, invited
// users, and a virtual passkey authenticator in Chromium.

import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  expect,
  request,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from "./test";

const port = Number(process.env.E2E_PORT ?? 8790);
/** The server with accounts; `localhost`, as passkeys need a host name. */
export const ACCOUNTS = `http://localhost:${port + 1}`;
const ADMIN_PASSWORD = "e2e admin password";

/** An API session: requests carry its cookie and CSRF token. */
export interface Api {
  get(url: string): Promise<APIResponse>;
  send(method: string, url: string, data?: unknown): Promise<APIResponse>;
}

/**
 * An API session as the first administrator. The first call uses the
 * server's setup link; later ones (and reruns against a reused server) sign
 * in with the password it set.
 */
export async function adminApi(): Promise<Api> {
  const ctx: APIRequestContext = await request.newContext({
    baseURL: ACCOUNTS,
  });
  let token = "";
  try {
    token = readFileSync(
      join(tmpdir(), `crossfire-creator-e2e-${port}.setup`),
      "utf8",
    ).trim();
  } catch {
    // A server started some other way: the password must be set already.
  }
  let res = token
    ? await ctx.post("/api/v1/auth/setup", {
        data: { token, password: ADMIN_PASSWORD },
      })
    : null;
  if (!res?.ok()) {
    res = await ctx.post("/api/v1/auth/login", {
      data: { name: "local", password: ADMIN_PASSWORD },
    });
  }
  expect(res.ok(), await res.text()).toBe(true);
  const { csrf } = (await res.json()) as { csrf: string };
  return {
    get: (url) => ctx.get(url),
    send: (method, url, data) =>
      ctx.fetch(url, { method, data, headers: { "X-CSRF-Token": csrf } }),
  };
}

/**
 * Signs the page in as the first administrator (through the API, so the
 * cookie is the page's).
 */
export async function signInAsAdmin(page: Page) {
  await adminApi();
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/login`, {
    data: { name: "local", password: ADMIN_PASSWORD },
  });
  expect(res.ok(), await res.text()).toBe(true);
}

/** Invites a new user; returns their name, id and setup token. */
export async function invite(admin: Api, prefix: string) {
  const name = `${prefix}-${Date.now().toString(36)}-${randomInt(1e6)}`;
  const res = await admin.send("POST", "/api/v1/users", { name });
  expect(res.status(), await res.text()).toBe(201);
  const body = (await res.json()) as {
    user: { id: number };
    setup_token: string;
  };
  return { name, id: body.user.id, token: body.setup_token };
}

/**
 * Gives the page a virtual platform authenticator that holds discoverable
 * passkeys and approves every request at once (Chromium only).
 */
export async function virtualAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send(
    "WebAuthn.addVirtualAuthenticator",
    {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    },
  );
  return {
    /** How many passkeys the authenticator holds. */
    async count() {
      const r = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
      return r.credentials.length;
    },
  };
}
