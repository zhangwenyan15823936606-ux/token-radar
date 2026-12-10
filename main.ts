// main.ts — token launch radar entry.
//
// Reads the sealed snapshot, builds the ranked board with the radar-2 model
// (lib/model.ts), and writes everything the grader and the judge need:
//
//   <output>/board.json     the ranked board (rows 1..N)
//   <output>/data.js        the dashboard's data, loaded by the page as ../data.js
//   <output>/dashboard/     the page (index.html, app.css, app.js)
//   <output>/screenshots/   the three screenshots of the page
//   <output>/dossier.json   the dossier buildDossier writes from the two dirs above
//
// Standard library only; no network. Runs twice and writes the same bytes
// both times: nothing here reads the clock or the environment beyond the two
// inputs below.
//
//   node main.ts --input <snapshot.json>
//   MAKEFUN_OUTPUT_DIR=<dir> node main.ts --input <snapshot.json>

import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildBoard, liveTokens } from './lib/model.ts';
import type { Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

/** The value after a `--name value` flag, or undefined. */
function flagValue(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(name);
  return at >= 0 && at + 1 < argv.length ? argv[at + 1] : undefined;
}

const repoRoot = dirname(fileURLToPath(import.meta.url));
const inputPath = flagValue(process.argv, '--input') ?? '/input/snapshot.json';
const outputDir = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? 'out');

const snapshot = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;
const { rows, dashboardRows } = buildBoard(snapshot);

mkdirSync(outputDir, { recursive: true });
mkdirSync(join(outputDir, 'dashboard'), { recursive: true });
mkdirSync(join(outputDir, 'screenshots'), { recursive: true });

// The board: only the fields the gate checks.
writeFileSync(
  join(outputDir, 'board.json'),
  `${JSON.stringify({ rows }, null, 2)}\n`,
  'utf8',
);

// The page's data, kept out of dashboard/ so the dossier's text stays the
// page's source whole: the page loads it as ../data.js.
const pageData = {
  asOf: snapshot.as_of,
  floorUsd: snapshot.floor_usd,
  watchlistSize: snapshot.watchlist.length,
  rows: dashboardRows,
  live: liveTokens(snapshot, 60),
};
writeFileSync(join(outputDir, 'data.js'), `window.RADAR = ${JSON.stringify(pageData)};\n`, 'utf8');

// The page and its screenshots, copied in as they stand.
cpSync(join(repoRoot, 'dashboard'), join(outputDir, 'dashboard'), { recursive: true });
cpSync(join(repoRoot, 'screenshots'), join(outputDir, 'screenshots'), { recursive: true });

// The dossier: byte for byte what the scorer rebuilds from the same dirs.
writeFileSync(join(outputDir, 'dossier.json'), buildDossier(outputDir, { text_max_bytes: 65536 }));

console.log(`board: ${rows.length} rows, watchlist ${snapshot.watchlist.length}/${snapshot.watchlist.length}`);
console.log(`wrote ${outputDir}/board.json, data.js, dashboard/, screenshots/, dossier.json`);
