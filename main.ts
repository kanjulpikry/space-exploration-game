// Starlight Salvage, a make.fun best-game-01 entry (Node 22+, standard library only). The game is this
// directory's game/ folder: plain static files a desktop browser loads offline (game/index.html and its
// ES modules, no library and no network request). This program hands it in:
//
//   1. validates the sources beside this file (game/index.html exists, game/ holds at least one file,
//      screenshots/ if present holds 1 to 4 JPG/PNG files each within 256 KiB), exiting 1 with a
//      message naming the missing or over-limit file if not;
//   2. copies game/ and screenshots/ to the output directory (MAKEFUN_OUTPUT_DIR, else /output); a
//      missing screenshots/ is a warning, and an empty screenshots/ is created in the output instead;
//   3. writes dossier.json there with the vendored make.fun library's buildDossier, under the scorer's
//      caps, reporting every refusal if buildDossier refuses the entry;
//   4. prints a build summary to stdout: version, ISO build time, files and bytes copied.
//
// Serve it locally with `node serve.ts`, then open http://localhost:8080.
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';
import { DOSSIER_MAX_BYTES, DOSSIER_MAX_IMAGES, DossierError, GAME_PATH_MAX_BYTES, INDEX_HTML_MAX_BYTES, type DossierCaps } from './vendor/makefun-game.ts';

const GAME_NAME = 'Starlight Salvage';
const GAME_VERSION = '1.1.0';
const buildTime = new Date().toISOString();

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const gameSrc = join(here, 'game');
const shotsSrc = join(here, 'screenshots');

// The scorer's own caps (reference/gate.json): only text_max_bytes shapes the bytes; the others refuse an entry the
// scorer would refuse (more than 4 screenshots or one over 256 KiB; more than 993 files in game/ or 48 MiB of game
// files, in all, or a path under game/ over 1000 bytes: game/ counts beside /output's own 1000-entry cap, its
// screenshots/ and dossier.json).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

// ---- build: validate, copy, write the dossier, summarise ----

/** Prints `main.ts: error: <message>` on stderr and exits 1 before anything is copied. */
function fail(message: string): never {
  console.error(`main.ts: error: ${message}`);
  process.exit(1);
}

/** The plain files under `dir` at any depth (symbolic links count as files, as cpSync copies them), with their bytes. */
function treeStats(dir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const e of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, e.name);
      if (e.isDirectory()) stack.push(path);
      else {
        files++;
        bytes += lstatSync(path).size;
      }
    }
  }
  return { files, bytes };
}

/** Whether `path` exists and is a directory (following links, as cpSync does for its source). */
function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Checks the sources before anything is copied and exits 1 naming the first problem. Returns whether screenshots/
 * exists beside this file (its absence is not an error here: the build warns and hands in an empty one).
 */
function validateSources(): boolean {
  if (!isDir(gameSrc)) fail(`game/ is missing or not a directory (expected ${gameSrc})`);
  const index = join(gameSrc, 'index.html');
  if (!existsSync(index)) fail(`game/index.html is missing (expected ${index})`);
  if (!statSync(index).isFile()) fail(`game/index.html is not a file (${index})`);
  if (treeStats(gameSrc).files === 0) fail(`game/ contains no files (${gameSrc})`);

  if (!existsSync(shotsSrc)) return false;
  if (!isDir(shotsSrc)) fail(`screenshots/ exists but is not a directory (${shotsSrc})`);
  const maxShots = caps.screenshots?.max ?? DOSSIER_MAX_IMAGES;
  const maxShotBytes = caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES;
  // The files buildDossier reads: plain files whose names do not start with '.', in name order.
  const shots = readdirSync(shotsSrc, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
  if (shots.length === 0) fail(`screenshots/ contains no JPG or PNG files (expected 1 to ${maxShots}, in ${shotsSrc})`);
  if (shots.length > maxShots) fail(`screenshots/ contains ${shots.length} files (max ${maxShots}): ${shots.join(', ')}`);
  for (const name of shots) {
    const path = join(shotsSrc, name);
    const st = statSync(path);
    if (!st.isFile()) fail(`screenshots/${name} is not a file (screenshots/ holds only JPG or PNG images)`);
    if (!['.jpg', '.jpeg', '.png'].includes(extname(name).toLowerCase())) {
      fail(`screenshots/${name} is not a JPG or PNG file (screenshots/ holds only .jpg, .jpeg or .png images)`);
    }
    if (st.size > maxShotBytes) {
      fail(`screenshots/${name} is ${st.size.toLocaleString('en-US')} bytes, over the ${maxShotBytes / 1024} KiB limit (${maxShotBytes.toLocaleString('en-US')} bytes)`);
    }
  }
  return true;
}

const haveShots = validateSources();

mkdirSync(out, { recursive: true });
cpSync(gameSrc, join(out, 'game'), { recursive: true });
const gameCopied = treeStats(gameSrc);
mkdirSync(join(out, 'screenshots'), { recursive: true });
let shotsCopied = { files: 0, bytes: 0 };
if (haveShots) {
  cpSync(shotsSrc, join(out, 'screenshots'), { recursive: true });
  shotsCopied = treeStats(shotsSrc);
} else {
  console.warn(`main.ts: warning: screenshots/ not found beside main.ts (${shotsSrc}); created an empty ${join(out, 'screenshots')}`);
}

let dossierBytes: number | undefined;
try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), dossier);
  dossierBytes = Buffer.byteLength(dossier);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  // buildDossier stops at its first refusal; print every one, each path with the cap it is over, and exit 1. The
  // grader keeps a run's output from you, so a local run (above) is where you read this before you submit.
  console.error(refusalReport(out, 'game', caps, err));
  process.exitCode = 1;
}

const fmt = (v: number): string => v.toLocaleString('en-US');
console.log(
  [
    `${GAME_NAME} ${GAME_VERSION} build summary`,
    `  build time:   ${buildTime}`,
    `  output:       ${out}`,
    `  game/:        ${fmt(gameCopied.files)} files, ${fmt(gameCopied.bytes)} bytes copied`,
    `  screenshots/: ${fmt(shotsCopied.files)} files, ${fmt(shotsCopied.bytes)} bytes copied${haveShots ? '' : ' (source missing; empty directory created)'}`,
    `  total:        ${fmt(gameCopied.files + shotsCopied.files)} files, ${fmt(gameCopied.bytes + shotsCopied.bytes)} bytes copied`,
    `  dossier.json: ${dossierBytes === undefined ? 'NOT written (see the refusals above)' : `${fmt(dossierBytes)} bytes written`}`,
  ].join('\n'),
);

// ---- dossier refusals: this block is the same in every make.fun game and app kit's main.ts ----

/**
 * Every refusal buildDossier would make of `dir` under `caps`, one line each, where buildDossier itself stops at the
 * first: a cap (`dossier cap:`) with the path over it and what was measured, a count or bytes, or another rule a file
 * breaks (`dossier:`). `root` is the directory the kit hands in, game or app. It reads only directory listings and
 * each screenshot's first 8 bytes.
 */
function dossierRefusals(dir: string, root: 'game' | 'app', caps: DossierCaps): string[] {
  const found: string[] = [];
  const n = (v: number): string => v.toLocaleString('en-US');
  const cap = (k: 'max_files' | 'max_bytes' | 'path_max_bytes'): number | undefined => (caps as unknown as Record<string, number | undefined>)[`${root}_${k}`];
  const isDirectory = (path: string): boolean => {
    try {
      return lstatSync(path).isDirectory();
    } catch {
      return false;
    }
  };
  const listing = (path: string, shown: string) => {
    try {
      return readdirSync(path, { withFileTypes: true });
    } catch {
      found.push(`dossier: ${shown} cannot be read`);
      return [];
    }
  };

  // The tree, walked as buildDossier walks it: every file, directory and link is an entry, and the files' sizes are summed.
  const treeDir = join(dir, root);
  const maxEntries = cap('max_files') ?? Infinity;
  const maxTreeBytes = cap('max_bytes') ?? Infinity;
  const maxPathBytes = cap('path_max_bytes') ?? GAME_PATH_MAX_BYTES;
  if (!isDirectory(treeDir)) found.push(`dossier: ${root}/ is missing or not a directory (it is a directory of static files, its index.html at its root)`);
  else {
    const files: { path: string; bytes: number }[] = [];
    const directories: string[] = [];
    const longPaths: string[] = [];
    // The entries in each directory at the tree's root, at any depth: where a count over the cap comes from.
    const under = new Map<string, number>();
    let entries = 0;
    const stack = [''];
    while (stack.length > 0) {
      const rel = stack.pop()!;
      for (const e of listing(rel === '' ? treeDir : join(treeDir, rel), rel === '' ? `${root}/` : `${root}/${rel}/`)) {
        const path = rel === '' ? e.name : `${rel}/${e.name}`;
        const pathBytes = Buffer.byteLength(path);
        if (pathBytes > maxPathBytes) longPaths.push(`dossier cap: ${root}/${path} is a path of ${n(pathBytes)} bytes (max ${n(maxPathBytes)})`);
        entries++;
        const top = path.split('/')[0]!;
        const st = lstatSync(join(treeDir, path));
        if (st.isDirectory()) {
          directories.push(path);
          stack.push(path);
        } else if (st.isFile()) files.push({ path, bytes: st.size });
        else found.push(`dossier: ${root}/${path} is a symbolic link or special file (${root}/ holds plain files and directories only)`);
        if (rel !== '') under.set(top, (under.get(top) ?? 0) + 1);
      }
    }
    found.push(...longPaths.slice(0, 5));
    if (longPaths.length > 5) found.push(`dossier cap: ... and ${n(longPaths.length - 5)} more paths under ${root}/ over ${n(maxPathBytes)} bytes`);
    if (entries > maxEntries) {
      const most = [...under].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([top, count]) => `${root}/${top}/ (${n(count)})`);
      found.push(`dossier cap: ${root}/ has ${n(entries)} files and directories (max ${n(maxEntries)})${most.length > 0 ? `; the most in ${most.join(', ')}` : ''}`);
    }
    const total = files.reduce((sum, f) => sum + f.bytes, 0);
    if (total > maxTreeBytes) {
      const largest = [...files].sort((a, b) => b.bytes - a.bytes).slice(0, 3).map((f) => `${root}/${f.path} (${n(f.bytes)} bytes)`);
      found.push(`dossier cap: ${root}/'s files come to ${n(total)} bytes (max ${n(maxTreeBytes)}); the largest: ${largest.join(', ')}`);
    }
    const index = files.find((f) => f.path === 'index.html');
    if (directories.includes('index.html')) found.push(`dossier: ${root}/index.html is a directory, not the page`);
    else if (index === undefined) found.push(`dossier: ${root}/index.html is missing (the page a browser opens, at ${root}/'s root)`);
    else if (index.bytes > INDEX_HTML_MAX_BYTES) found.push(`dossier cap: ${root}/index.html is ${n(index.bytes)} bytes (max ${n(INDEX_HTML_MAX_BYTES)})`);
  }

  // screenshots/: its plain files whose names do not start with '.', in name order, as buildDossier reads them.
  const shotsDir = join(dir, 'screenshots');
  const maxShots = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDirectory(shotsDir)) found.push('dossier: screenshots/ is missing or not a directory (it holds your PNG or JPEG screenshots, the first by name the cover)');
  else {
    const shots = listing(shotsDir, 'screenshots/')
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    if (shots.length === 0) found.push('dossier: screenshots/ holds no image (the first by name is the cover)');
    if (shots.length > maxShots) found.push(`dossier cap: screenshots/ has ${n(shots.length)} files (max ${n(maxShots)}): ${shots.join(', ')}`);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const name of shots) {
      const path = join(shotsDir, name);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) found.push(`dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
      const bytes = lstatSync(path).size;
      if (bytes > maxShotBytes) found.push(`dossier cap: screenshots/${name} is ${n(bytes)} bytes (max ${n(maxShotBytes)})`);
      const head = Buffer.alloc(8);
      const fd = openSync(path, 'r');
      try {
        readSync(fd, head, 0, 8, 0);
      } finally {
        closeSync(fd);
      }
      if (!head.equals(png) && !(head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)) {
        found.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG (screenshots/ holds only the images: keep a file such as shots.json beside it)`);
      }
    }
  }
  return found;
}

/** What main.ts prints on stderr when buildDossier refuses: every refusal dossierRefusals finds, then buildDossier's own words. */
function refusalReport(dir: string, root: 'game' | 'app', caps: DossierCaps, err: Error): string {
  let found: string[] = [];
  try {
    found = dossierRefusals(dir, root, caps);
  } catch {
    // A file that went away mid-walk: buildDossier's own words below still name what it refused.
  }
  if (found.length === 0) return `main.ts: no dossier.json written: ${err.message}`;
  return [
    `main.ts: no dossier.json written: buildDossier refuses this entry (${found.length === 1 ? '1 reason' : `${found.length} reasons`}):`,
    ...found.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${err.message})`,
  ].join('\n');
}
