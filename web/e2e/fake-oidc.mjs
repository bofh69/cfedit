// A fake OpenID Connect provider for the end-to-end tests: discovery, a
// sign-in page that asks only for a user name, the token endpoint (with
// client_secret_basic and PKCE) and RS256-signed ID tokens. Under /gh it
// is also a fake GitHub (Enterprise Server): plain OAuth 2.0 with the
// client secret in the form, then the user and e-mail API. e2e/server.mjs
// starts it next to the server with accounts.

import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomBytes,
} from "node:crypto";
import { createServer } from "node:http";

export const CLIENT_ID = "crossfire-creator-e2e";
export const CLIENT_SECRET = "e2e secret";

const b64url = (buf) => Buffer.from(buf).toString("base64url");
const escape = (s) =>
  String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Starts the provider on `port`; returns its issuer URL and the fake
 * GitHub's address. */
export function startFakeOidc(port) {
  const issuer = `http://127.0.0.1:${port}`;
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const jwk = {
    ...publicKey.export({ format: "jwk" }),
    kid: "e2e",
    use: "sig",
    alg: "RS256",
  };
  /** code → what the token endpoint needs. */
  const codes = new Map();
  /** GitHub access token → user name. */
  const ghTokens = new Map();
  const github = `${issuer}/gh`;

  function idToken(claims) {
    const header = b64url(
      JSON.stringify({ alg: "RS256", typ: "JWT", kid: "e2e" }),
    );
    const body = b64url(JSON.stringify(claims));
    const sign = createSign("RSA-SHA256");
    sign.update(`${header}.${body}`);
    return `${header}.${body}.${b64url(sign.sign(privateKey))}`;
  }

  function json(res, status, value) {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(value));
  }

  async function form(req) {
    let text = "";
    for await (const chunk of req) text += chunk;
    return new URLSearchParams(text);
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    if (url.pathname === "/.well-known/openid-configuration") {
      return json(res, 200, {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
      });
    }
    if (url.pathname === "/jwks") return json(res, 200, { keys: [jwk] });
    const gh = url.pathname.startsWith("/gh/");
    const path = gh ? url.pathname.slice(3) : url.pathname;
    if (gh && path === "/login/oauth/access_token" && req.method === "POST") {
      // GitHub answers errors with 200 OK.
      const f = await form(req);
      const grant = codes.get(f.get("code"));
      codes.delete(f.get("code"));
      const challenge = b64url(
        createHash("sha256")
          .update(f.get("code_verifier") ?? "")
          .digest(),
      );
      if (
        f.get("client_id") !== CLIENT_ID ||
        f.get("client_secret") !== CLIENT_SECRET ||
        !grant ||
        grant.challenge !== challenge ||
        grant.redirect !== f.get("redirect_uri")
      ) {
        return json(res, 200, { error: "bad_verification_code" });
      }
      const token = `gho_${b64url(randomBytes(16))}`;
      ghTokens.set(token, grant.user);
      return json(res, 200, { access_token: token, token_type: "bearer" });
    }
    if (gh && path.startsWith("/api/v3/user")) {
      const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
      const user = ghTokens.get(token);
      if (!user) return json(res, 401, { message: "Bad credentials" });
      // A stable numeric id per user name.
      const id = createHash("sha256").update(user).digest().readUInt32BE(0);
      if (path === "/api/v3/user") {
        return json(res, 200, { id, login: user, name: `${user} Hub` });
      }
      if (path === "/api/v3/user/emails") {
        return json(res, 200, [
          { email: `${user}@example.org`, primary: true, verified: true },
        ]);
      }
    }
    const authorize = gh ? "/login/oauth/authorize" : "/authorize";
    const title = gh ? "Fake GitHub" : "Fake SSO";
    if (path === authorize && req.method === "GET") {
      const q = url.searchParams;
      if (
        q.get("client_id") !== CLIENT_ID ||
        q.get("code_challenge_method") !== "S256" ||
        (gh && q.has("nonce"))
      ) {
        res.writeHead(400);
        return res.end("bad request");
      }
      // The sign-in page: the query goes along in hidden fields.
      const hidden = [...q]
        .map(
          ([k, v]) =>
            `<input type="hidden" name="${escape(k)}" value="${escape(v)}">`,
        )
        .join("");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(
        `<!doctype html><title>${title}</title><form method="post" action="${url.pathname}">` +
          `${hidden}<label>${title} user <input name="user" required></label>` +
          `<button>Continue</button><button name="deny" value="1" formnovalidate>Cancel</button></form>`,
      );
    }
    if (path === authorize && req.method === "POST") {
      const f = await form(req);
      const back = new URL(f.get("redirect_uri"));
      back.searchParams.set("state", f.get("state"));
      if (f.get("deny")) {
        back.searchParams.set("error", "access_denied");
        back.searchParams.set("error_description", "The user cancelled");
      } else {
        const code = b64url(randomBytes(16));
        codes.set(code, {
          user: f.get("user"),
          nonce: f.get("nonce"),
          challenge: f.get("code_challenge"),
          redirect: f.get("redirect_uri"),
        });
        back.searchParams.set("code", code);
      }
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (url.pathname === "/token" && req.method === "POST") {
      const f = await form(req);
      const auth = req.headers.authorization ?? "";
      const expected =
        "Basic " +
        Buffer.from(
          `${encodeURIComponent(CLIENT_ID)}:${new URLSearchParams({ s: CLIENT_SECRET }).toString().slice(2)}`,
        ).toString("base64");
      const grant = codes.get(f.get("code"));
      codes.delete(f.get("code"));
      const challenge = b64url(
        createHash("sha256")
          .update(f.get("code_verifier") ?? "")
          .digest(),
      );
      if (
        auth !== expected ||
        !grant ||
        grant.challenge !== challenge ||
        grant.redirect !== f.get("redirect_uri")
      ) {
        return json(res, 400, { error: "invalid_grant" });
      }
      const now = Math.floor(Date.now() / 1000);
      return json(res, 200, {
        access_token: "unused",
        token_type: "Bearer",
        id_token: idToken({
          iss: issuer,
          aud: CLIENT_ID,
          sub: `sub-${grant.user}`,
          iat: now,
          exp: now + 300,
          nonce: grant.nonce,
          email: `${grant.user}@example.org`,
          email_verified: true,
          preferred_username: grant.user,
        }),
      });
    }
    res.writeHead(404);
    res.end("not found");
  });
  server.listen(port, "127.0.0.1");
  return { issuer, github, server };
}
