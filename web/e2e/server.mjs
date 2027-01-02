// Starts Crossfire Creator for the end-to-end tests: builds throw-away git
// repositories of maps and arches, the web client and the server, then runs
// two servers on the same repositories: one in single-user mode on
// E2E_PORT (default 8790), and one with accounts on the next port, at
// http://localhost (passkeys need a host name), which can also sign in with
// a fake OpenID Connect provider and a fake GitHub on the port after that
// (e2e/fake-oidc.mjs). A third, with accounts and the fake GitHub, sits
// behind a proxy that serves it at http://localhost:<E2E_PORT + 3>/crossfire-creator/
// and strips that path, as nginx does in production.
// The second one's setup link
// for the first administrator is written to `setupFile` (see
// e2e/accounts.ts). Playwright starts this as its web server and stops it
// after the tests.

import { execFileSync, spawn } from "node:child_process";
import { request as httpRequest, createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CLIENT_ID, CLIENT_SECRET, startFakeOidc } from "./fake-oidc.mjs";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = resolve(web, "..");
const port = process.env.E2E_PORT ?? "8790";
const multiPort = String(Number(port) + 1);
const oidcPort = Number(port) + 2;
const proxyPort = Number(port) + 3;
const subPathPort = Number(port) + 4;
const setupFile = join(tmpdir(), `crossfire-creator-e2e-${port}.setup`);
const dir = mkdtempSync(join(tmpdir(), "crossfire-creator-e2e-"));

function git(repo, ...args) {
  execFileSync(
    "git",
    [
      "-C",
      repo,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { stdio: "ignore" },
  );
}

/** A git repository holding `files` (path → text) in one commit. */
function repo(name, files) {
  const r = join(dir, name);
  mkdirSync(r);
  git(r, "init", "-q");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(r, path)), { recursive: true });
    writeFileSync(join(r, path), text);
  }
  git(r, "add", ".");
  git(r, "commit", "-q", "-m", "Fixture");
  return r;
}

/** A map file: a header, then objects as [arch, x, y, ...attribute lines]. */
function map(name, width, height, objects, header = []) {
  let s = `arch map\nname ${name}\nwidth ${width}\nheight ${height}\n`;
  for (const line of header) s += `${line}\n`;
  s += "end\n";
  for (const [arch, x, y, ...attrs] of objects) {
    s += `arch ${arch}\n`;
    if (x) s += `x ${x}\n`;
    if (y) s += `y ${y}\n`;
    for (const a of attrs) s += `${a}\n`;
    s += "end\n";
  }
  return s;
}

/** Floor on every tile of a width × height map. */
function floor(width, height) {
  const out = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) out.push(["grass", x, y]);
  return out;
}

/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

const arches = {
  "floor/grass.arc":
    "Object grass\nface grass.111\nis_floor 1\nno_pick 1\nend\n",
  "wall/wall.arc":
    "Object wall\nface wall.111\nblocksview 1\nno_pass 1\nno_pick 1\nend\n",
  "exit/door.arc": "Object door\nface door.111\ntype 66\nno_pick 1\nend\n",
  "misc/chest.arc": "Object chest\nface chest.111\ntype 122\nend\n",
  // Two faces in the chest's folder, for its face dropdown.
  "misc/chest.base.111.png": PNG,
  "misc/chest_open.base.111.png": PNG,
  // The chest's licence: it covers chest.base.111.png, not chest_open.
  "misc/chest.base.LICENSE":
    "comment Drawn for the tests.\nlicense CC BY 3.0\nlicenseurl https://creativecommons.org/licenses/by/3.0/legalcode\nsourcename Tester\n",
  // A two-tile object: its head and a part one tile to the right.
  // A 2×2 building that is an exit, like the shops on the world maps.
  "exit/tower.arc":
    "Object tower\nface tower.111\ntype 66\nno_pick 1\nend\nMore\nObject tower_2\nface tower.111\ntype 66\nx 1\nend\nMore\nObject tower_3\nface tower.111\ntype 66\ny 1\nend\nMore\nObject tower_4\nface tower.111\ntype 66\nx 1\ny 1\nend\n",
  "misc/cart.arc":
    "Object cart\nface cart.111\nno_pick 1\nend\nMore\nObject cart_2\nface cart.111\nx 1\nend\n", // Treasure lists: one picked from three, and one that uses it.
  // Event connectors, for the inspector's events (e2e/objecteditor.spec.ts).
  "system/event_say.arc":
    "Object event_say\ntype 116\nsubtype 6\ninvisible 1\nno_drop 1\nend\n",
  "system/event_apply.arc":
    "Object event_apply\ntype 116\nsubtype 1\ninvisible 1\nno_drop 1\nend\n",
  "misc/chest.trs":
    "##\ntreasureone chest_loot\n\tarch chest\n\t\tchance 3\nmore\n\tarch wall\n\t\tchance 1\n\t\tnrof 2\nmore\n\tlist NONE\n\t\tchance 4\nend\n\n##\ntreasure chest_extra\n\tlist chest_loot\n\t\tchance 50\n\tno\n\t\tarch grass\n\tend\nend\n",
};

// The fixture maps. Tests depend on these positions.
const maps = {
  // 6×5: an exit at 2,2 to `dest` (tile 1,1); a cart (two tiles) at 3,0;
  // a chest at 4,3; a wall along the bottom row; and a 2×2 tower at 0,2
  // (to 1,3) that is an exit to `dest` (tile 3,3).
  "test/start": map("Start", 6, 5, [
    ...floor(6, 5),
    ["door", 2, 2, "slaying dest", "hp 1", "sp 1"],
    ["cart", 3, 0],
    ["chest", 4, 3],
    ["tower", 0, 2, "slaying dest", "hp 3", "sp 3"],
    ...[0, 1, 2, 3, 4, 5].map((x) => ["wall", x, 4]),
  ]),
  "test/dest": map("Destination", 4, 4, [
    ...floor(4, 4),
    ["door", 0, 0, "slaying start", "hp 2", "sp 2"],
  ]),
  // Two maps tiled side by side: east is to the right of west.
  "test/west": map("West", 4, 4, floor(4, 4), ["tile_path_2 east"]),
  "test/east": map("East", 4, 4, floor(4, 4), ["tile_path_4 west"]),
  // An exit to a random map, which ends at maps/test/start.
  "test/random": map("Random", 3, 3, [
    ...floor(3, 3),
    [
      "door",
      1,
      1,
      "slaying /!",
      "msg",
      "layoutstyle onion",
      "xsize 20",
      "ysize 20",
      "dungeon_depth 2",
      "final_map /test/start",
      "endmsg",
    ],
  ]),
  // Big enough to scroll at any zoom.
  "test/big": map("Big", 80, 80, floor(80, 80)),
  // For each browser, a 3×1 map, and a map with an exit to its tile 2,0,
  // to fix when the first one shrinks (e2e/exitfix.spec.ts).
  ...Object.fromEntries(
    ["chromium", "firefox"].flatMap((b) => [
      [`test/narrow-${b}`, map("Narrow", 3, 1, floor(3, 1))],
      [
        `test/narrowdoor-${b}`,
        map("Narrow door", 1, 1, [
          ["door", 0, 0, `slaying narrow-${b}`, "hp 2", "sp 0"],
        ]),
      ],
    ]),
  ),
  // For each browser, a 3×3 map with an exit at 1,1 to tile 1,0 of a
  // 2×2 map, which only one test copies (exits lead to the copy).
  ...Object.fromEntries(
    ["chromium", "firefox"].flatMap((b) => [
      [
        `test/lookout-${b}`,
        map("Lookout", 3, 3, [
          ...floor(3, 3),
          ["door", 1, 1, `slaying top-${b}`, "hp 1", "sp 0"],
        ]),
      ],
      [`test/top-${b}`, map("Top", 2, 2, floor(2, 2))],
      // Where the editor's exit tests lead: their copies of test/start
      // lead here instead of to test/dest, which the viewer's tests
      // need uncopied.
      [`test/summit-${b}`, map("Summit", 2, 2, floor(2, 2))],
    ]),
  ),
  // For each browser, a map for the editing journey (e2e/editflow.spec.ts):
  // 4×3 of grass with a wall at 3,2. And one for the Fill tool
  // (e2e/fill.spec.ts): 5×3 with no floor at all, but a wall across the
  // middle row, so a floor fill from the top row either stops there or
  // goes on to the bottom one.
  ...Object.fromEntries(
    ["chromium", "firefox"].flatMap((b) => [
      [
        `test/journey-${b}`,
        map("Journey", 4, 3, [...floor(4, 3), ["wall", 3, 2]]),
      ],
      [
        `test/divided-${b}`,
        map(
          "Divided",
          5,
          3,
          [0, 1, 2, 3, 4].map((x) => ["wall", x, 1]),
        ),
      ],
    ]),
  ),
  // Monsters that pace, wander and stand still, and a generator, for the
  // monster movement overlay (chests set up as monsters).
  "test/pasture": map("Pasture", 10, 6, [
    ...floor(10, 6),
    ...[0, 1, 2, 3, 4, 5].map((y) => ["wall", 6, y]),
    ["chest", 2, 1, "monster 1", "alive 1", "attack_movement 64"],
    ["chest", 2, 4, "monster 1", "alive 1", "random_movement 1"],
    ["chest", 8, 1, "monster 1", "alive 1", "stand_still 1"],
    ["chest", 8, 4, "generator 1", "generator_radius 1"],
  ]),
  // A map where applying the gate's lever moves the player on in test/Gate.
  "test/gatehouse": map("Gatehouse", 3, 3, [
    ...floor(3, 3),
    ["quest_advance_apply", 2, 1, "name test/Gate 10>20"],
    // The guard at the gate speaks test/guard.msg.
    [
      "chest",
      0,
      2,
      "name Gate guard",
      "arch npc_dialog",
      "name /test/guard.msg",
      "end",
    ],
    // A porter with an old-style @match message.
    [
      "chest",
      2,
      2,
      "name Porter",
      "msg",
      "@match hello|hi",
      "Welcome, traveller.",
      "@reply job What do you do?",
      "@match job",
      "I carry bags.",
      "endmsg",
    ],
  ]),
  // A CFAnim scene, started by an event in a chest in the hall and by a
  // dialogue rule that asks for its other scene. The scene has a command
  // the plugin does not know.
  "test/hall": map("Hall", 4, 3, [
    ...floor(4, 3),
    [
      "chest",
      1,
      1,
      "arch event_time",
      "title Animator",
      "slaying /test/dance.animation",
      "end",
    ],
  ]),
  "test/dance.animation":
    "[Config]\nname= Dance\nvictimtype= object\nvictim= who\nanimation= Dance\n[Dance]\n0 say Watch this!\n1 moveto 2 1\n1 spin\n[Bow]\n1 say Thank you.\n",
  "test/dancer.msg": `{
  "location" : "test_dancer",
  "rules": [
  {
  "match" : ["bow"],
  "pre" : [],
  "post" : [["animate", "/test/dance.animation", "Bow"]],
  "msg" : ["Gladly."]
  }
]}
`,
  // A quest, and a dialogue that uses it (its rule 3 names a step the
  // quest does not have).
  "test/test.quests":
    "quest test/Gate\ntitle The gate\nstep 10\ndescription\nAsk the guard.\nend_description\nend_step\nstep 20\nfinishes_quest\ndescription\nDone.\nend_description\nend_step\nend_quest\n",
  // A dialogue that takes the guard's rules.
  "test/captain.msg": `{"rules": [{"include": ["guard.msg"]}]}
`,
  "test/guard.msg": `{
  "location" : "test_guard",
  "rules": [
  {
  "match" : ["hello", "hi"],
  "pre" : [["token", "met", "0"]],
  "post" : [["settoken", "met", "1"]],
  "msg" : ["Halt! Who goes there?"],
  "replies" : [["gate", "Can I pass the gate?", "2"]]
  }, {
  "match" : ["gate"],
  "pre" : [],
  "post" : [["quest", "test/Gate", "10"]],
  "msg" : ["Only with a pass."]
  }, {
  "match" : ["pass"],
  "pre" : [["quest", "test/Gate", "15"]],
  "post" : [],
  "msg" : ["Go on, then."]
  }
]}
`,
};

const mapsRepo = repo("crossfire-maps", maps);
// A map with two commits, for its history: the second renames it, gives
// it a difficulty and puts a wall on tile 1,1.
for (const [message, text] of [
  ["Add the history map", map("Old", 3, 3, floor(3, 3))],
  [
    "Wall it in",
    map("New", 3, 3, [...floor(3, 3), ["wall", 1, 1]], ["difficulty 3"]),
  ],
]) {
  mkdirSync(join(mapsRepo, "test"), { recursive: true });
  writeFileSync(join(mapsRepo, "test/history"), text);
  git(mapsRepo, "add", ".");
  git(mapsRepo, "commit", "-q", "-m", message);
}
const archRepo = repo("crossfire-arch", arches);

const toml = (s) => JSON.stringify(s);
/** Writes a server config and returns its path. */
function config(name, listenPort, extra, tail = [], metrics = false) {
  const path = join(dir, `${name}.toml`);
  writeFileSync(
    path,
    [
      `listen = ${toml(`127.0.0.1:${listenPort}`)}`,
      `data_dir = ${toml(join(dir, `${name}-data`))}`,
      `web_dir = ${toml(join(web, "dist"))}`,
      ...extra,
      `metrics = ${metrics}`,
      "",
      "[[repository]]",
      'name = "crossfire-maps"',
      `path = ${toml(mapsRepo)}`,
      'mount = "maps"',
      "",
      "[[repository]]",
      'name = "crossfire-arch"',
      `path = ${toml(archRepo)}`,
      'mount = "arch"',
      "arches = true",
      "",
      ...tail,
    ].join("\n"),
  );
  return path;
}
const singleConfig = config("single", port, ["single_user = true"]);
const oidc = startFakeOidc(oidcPort);
const multiConfig = config(
  "multi",
  multiPort,
  [`public_url = ${toml(`http://localhost:${multiPort}`)}`],
  [
    "[[oidc]]",
    'id = "fake"',
    'name = "Fake SSO"',
    `issuer = ${toml(oidc.issuer)}`,
    `client_id = ${toml(CLIENT_ID)}`,
    `client_secret = ${toml(CLIENT_SECRET)}`,
    "",
    "[[oidc]]",
    'id = "github"',
    'name = "GitHub"',
    'kind = "github"',
    `url = ${toml(oidc.github)}`,
    `client_id = ${toml(CLIENT_ID)}`,
    `client_secret = ${toml(CLIENT_SECRET)}`,
    'first_sign_in = "create"',
    "",
  ],
  true,
);
const subPathConfig = config(
  "subpath",
  subPathPort,
  [`public_url = ${toml(`http://localhost:${proxyPort}/crossfire-creator`)}`],
  [
    "[[oidc]]",
    'id = "github"',
    'name = "GitHub"',
    'kind = "github"',
    `url = ${toml(oidc.github)}`,
    `client_id = ${toml(CLIENT_ID)}`,
    `client_secret = ${toml(CLIENT_SECRET)}`,
    'first_sign_in = "create"',
    "",
  ],
);

/**
 * The proxy in front of the third server: /crossfire-creator/… goes to it without
 * /crossfire-creator, /crossfire-creator is sent on to /crossfire-creator/, and nothing else is there.
 */
const proxy = createServer((req, res) => {
  if (req.url === "/crossfire-creator") {
    res.writeHead(301, { location: "/crossfire-creator/" });
    return res.end();
  }
  if (!req.url.startsWith("/crossfire-creator/")) {
    res.writeHead(404);
    return res.end();
  }
  const upstream = httpRequest(
    {
      host: "127.0.0.1",
      port: subPathPort,
      method: req.method,
      path: req.url.slice("/crossfire-creator".length),
      headers: req.headers,
    },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", () => {
    res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
}).listen(proxyPort, "127.0.0.1");

// The client and server under test are the ones in this checkout.
if (!process.env.E2E_SKIP_BUILD) {
  execFileSync("npm", ["run", "build"], { cwd: web, stdio: "inherit" });
  execFileSync("cargo", ["build", "-p", "crossfire-creator-server"], {
    cwd: root,
    stdio: "inherit",
  });
}
const bin = join(root, "target", "debug", "crossfire-creator-server");
rmSync(setupFile, { force: true });
const servers = [];
const stop = () => {
  for (const s of servers) s.kill();
  oidc.server.close();
  proxy.close();
  rmSync(dir, { recursive: true, force: true });
  rmSync(setupFile, { force: true });
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
function watch(server) {
  servers.push(server);
  server.on("exit", (code) => {
    stop();
    process.exit(code ?? 0);
  });
}

// The server with accounts first: once it has printed the setup link, it
// is ready, and the single-user server's health check (which Playwright
// waits for) means both are up.
const multi = spawn(bin, [multiConfig], {
  stdio: ["ignore", "pipe", "inherit"],
});
watch(multi);
await new Promise((resolve) => {
  createInterface({ input: multi.stdout }).on("line", (line) => {
    process.stdout.write(`[accounts] ${line}\n`);
    const m = line.match(/#setup=([0-9a-f]{64})/);
    if (m) {
      writeFileSync(setupFile, m[1]);
      resolve();
    }
  });
});
watch(spawn(bin, [subPathConfig], { stdio: ["ignore", "ignore", "inherit"] }));
watch(spawn(bin, [singleConfig], { stdio: "inherit" }));
