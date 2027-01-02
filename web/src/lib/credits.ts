// Who and what Crossfire Creator is built on, for the About dialog. Each entry
// names the packages it stands for, so a test can check that every
// direct dependency of the web app and the Rust crates is credited.

export interface Credit {
  name: string;
  url: string;
  /** The licence, as an SPDX expression or in words. */
  licence?: string;
  /** What Crossfire Creator uses it for. */
  what: string;
  /** The npm packages or Rust crates it stands for. */
  packages?: string[];
}

export interface CreditGroup {
  title: string;
  credits: Credit[];
}

export const CREDITS: CreditGroup[] = [
  {
    title: "Crossfire",
    credits: [
      {
        name: "Crossfire",
        url: "https://crossfire.real-time.com/",
        licence: "GPL-2.0",
        what: "the game whose maps, arches and other files this edits; the attribute form's types, labels and descriptions come from its server's documentation and headers",
      },
      {
        name: "Gridarta",
        url: "https://sourceforge.net/projects/gridarta/",
        what: "Crossfire's map editor; its type definitions are the source of the server's type documentation, and its features guided this editor's",
      },
    ],
  },
  {
    title: "In the browser",
    credits: [
      {
        name: "Svelte",
        url: "https://svelte.dev/",
        licence: "MIT",
        what: "the user interface",
        packages: ["svelte"],
      },
      {
        name: "CodeMirror",
        url: "https://codemirror.net/",
        licence: "MIT",
        what: "the text editor",
        packages: ["codemirror", "@codemirror/*"],
      },
      {
        name: "Lezer",
        url: "https://lezer.codemirror.net/",
        licence: "MIT",
        what: "the text editor's colours",
        packages: ["@lezer/*"],
      },
      {
        name: "Inter",
        url: "https://rsms.me/inter/",
        licence: "OFL-1.1",
        what: "the font of the interface, by Rasmus Andersson (packaged by Fontsource)",
        packages: ["@fontsource-variable/inter"],
      },
      {
        name: "JetBrains Mono",
        url: "https://www.jetbrains.com/lp/mono/",
        licence: "OFL-1.1",
        what: "the font of code and file text (packaged by Fontsource)",
        packages: ["@fontsource-variable/jetbrains-mono"],
      },
      {
        name: "Vite",
        url: "https://vite.dev/",
        licence: "MIT",
        what: "building the web app",
        packages: ["vite"],
      },
    ],
  },
  {
    title: "On the server",
    credits: [
      {
        name: "Rust",
        url: "https://www.rust-lang.org/",
        licence: "MIT OR Apache-2.0",
        what: "the language the server and cfsync are written in",
      },
      {
        name: "Git",
        url: "https://git-scm.com/",
        licence: "GPL-2.0-only",
        what: "keeping the repositories, their history and commits",
      },
      {
        name: "SQLite",
        url: "https://sqlite.org/",
        licence: "public domain",
        what: "the database of users, copies and requests",
      },
      {
        name: "Tokio, Axum, Tower HTTP and tracing",
        url: "https://tokio.rs/",
        licence: "MIT",
        what: "the web server and its logs",
        packages: [
          "tokio",
          "tokio-util",
          "axum",
          "tower-http",
          "tracing",
          "tracing-subscriber",
        ],
      },
      {
        name: "SQLx",
        url: "https://github.com/launchbadge/sqlx",
        licence: "MIT OR Apache-2.0",
        what: "talking to the database",
        packages: ["sqlx"],
      },
      {
        name: "webauthn-rs",
        url: "https://github.com/kanidm/webauthn-rs",
        licence: "MPL-2.0",
        what: "passkeys",
        packages: ["webauthn-rs"],
      },
      {
        name: "reqwest and rustls",
        url: "https://github.com/seanmonstar/reqwest",
        licence: "MIT OR Apache-2.0",
        what: "talking to sign-in providers, and cfsync to CF Creator servers",
        packages: ["reqwest", "rustls-pki-types"],
      },
      {
        name: "Lettre",
        url: "https://lettre.rs/",
        licence: "MIT",
        what: "sending e-mail",
        packages: ["lettre"],
      },
      {
        name: "jsonwebtoken",
        url: "https://github.com/Keats/jsonwebtoken",
        licence: "MIT",
        what: "checking sign-in providers' tokens",
        packages: ["jsonwebtoken"],
      },
      {
        name: "RustCrypto",
        url: "https://github.com/RustCrypto",
        licence: "MIT OR Apache-2.0",
        what: "password hashing (Argon2), HMAC, SHA-1 and SHA-2",
        packages: ["argon2", "hmac", "sha1", "sha2"],
      },
      {
        name: "Serde, serde_json and toml",
        url: "https://serde.rs/",
        licence: "MIT OR Apache-2.0",
        what: "reading and writing JSON and the settings file",
        packages: ["serde", "serde_json", "toml"],
      },
      {
        name: "tar and flate2",
        url: "https://github.com/rust-lang/flate2-rs",
        licence: "MIT OR Apache-2.0",
        what: "archives of the repositories",
        packages: ["tar", "flate2"],
      },
      {
        name: "And more",
        url: "https://crates.io/",
        what: "anyhow, base64, getrandom, hostname, tempfile, url and uuid, each under MIT or Apache-2.0",
        packages: [
          "anyhow",
          "base64",
          "getrandom",
          "hostname",
          "tempfile",
          "url",
          "uuid",
        ],
      },
    ],
  },
];

/** Whether `name` is one of the packages the credits stand for. */
export function credited(name: string): boolean {
  return CREDITS.some((g) =>
    g.credits.some((c) =>
      (c.packages ?? []).some((p) =>
        p.endsWith("/*") ? name.startsWith(p.slice(0, -1)) : p === name,
      ),
    ),
  );
}
