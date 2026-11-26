// Starts cfedit for the end-to-end tests: builds throw-away git
// repositories of maps and arches, the web client and the server, then runs
// the server in single-user mode on E2E_PORT (default 8790). Playwright
// starts this as its web server and stops it after the tests.

import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = resolve(web, "..");
const port = process.env.E2E_PORT ?? "8790";
const dir = mkdtempSync(join(tmpdir(), "cfedit-e2e-"));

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

const arches = {
  "floor/grass.arc":
    "Object grass\nface grass.111\nis_floor 1\nno_pick 1\nend\n",
  "wall/wall.arc":
    "Object wall\nface wall.111\nblocksview 1\nno_pass 1\nno_pick 1\nend\n",
  "exit/door.arc": "Object door\nface door.111\ntype 66\nno_pick 1\nend\n",
  "misc/chest.arc": "Object chest\nface chest.111\ntype 122\nend\n",
  // A two-tile object: its head and a part one tile to the right.
  // A 2×2 building that is an exit, like the shops on the world maps.
  "exit/tower.arc":
    "Object tower\nface tower.111\ntype 66\nno_pick 1\nend\nMore\nObject tower_2\nface tower.111\ntype 66\nx 1\nend\nMore\nObject tower_3\nface tower.111\ntype 66\ny 1\nend\nMore\nObject tower_4\nface tower.111\ntype 66\nx 1\ny 1\nend\n",
  "misc/cart.arc":
    "Object cart\nface cart.111\nno_pick 1\nend\nMore\nObject cart_2\nface cart.111\nx 1\nend\n",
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
  // Big enough to scroll at any zoom.
  "test/big": map("Big", 80, 80, floor(80, 80)),
};

const mapsRepo = repo("crossfire-maps", maps);
const archRepo = repo("crossfire-arch", arches);

const config = join(dir, "cfedit.toml");
const toml = (s) => JSON.stringify(s);
writeFileSync(
  config,
  [
    `listen = ${toml(`127.0.0.1:${port}`)}`,
    `data_dir = ${toml(join(dir, "data"))}`,
    `web_dir = ${toml(join(web, "dist"))}`,
    "single_user = true",
    "metrics = false",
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
  ].join("\n"),
);

// The client and server under test are the ones in this checkout.
if (!process.env.E2E_SKIP_BUILD) {
  execFileSync("npm", ["run", "build"], { cwd: web, stdio: "inherit" });
  execFileSync("cargo", ["build", "-p", "cfedit-server"], {
    cwd: root,
    stdio: "inherit",
  });
}
const server = spawn(join(root, "target", "debug", "cfedit-server"), [config], {
  stdio: "inherit",
});
const stop = () => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
server.on("exit", (code) => {
  rmSync(dir, { recursive: true, force: true });
  process.exit(code ?? 0);
});
