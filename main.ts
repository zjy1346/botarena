/**
 * BotArena build entry (Node 22+, no external dependencies).
 *
 * Run:  node main.ts            (Node >= 22.6 strips types natively;
 *                                on Node 22.6-22.17 add --experimental-strip-types)
 *
 * Writes to /output (override with OUTPUT_DIR for a local dry run):
 *   /output/game/index.html   the arena (open in desktop Chrome, file:// works)
 *   /output/game/logic.js     deterministic core logic, loaded by index.html
 *   /output/screenshots/      1280x800 screenshots (see screenshots/README.md)
 *   /output/dossier.json      machine-readable summary of this entry
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { buildDossier } from "./vendor/makefun-game.ts";

const sourceDir: string = dirname(fileURLToPath(import.meta.url));
const outputDir: string = process.env.OUTPUT_DIR ?? "/output";

function copyTree(from: string, to: string): string[] {
  const copied: string[] = [];
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const src = join(from, name);
    const dst = join(to, name);
    if (statSync(src).isDirectory()) {
      copied.push(...copyTree(src, dst));
    } else {
      copyFileSync(src, dst);
      copied.push(dst);
    }
  }
  return copied;
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function main(): void {
  const gameSource = join(sourceDir, "game");
  if (!existsSync(join(gameSource, "index.html")) || !existsSync(join(gameSource, "logic.js"))) {
    throw new Error("game/index.html and game/logic.js must sit next to main.ts");
  }

  mkdirSync(outputDir, { recursive: true });
  const gameFiles = copyTree(gameSource, join(outputDir, "game"));

  // Screenshots are taken separately at 1280x800; always create the folder
  // and copy whatever is present (at minimum the placeholder note).
  const screenshotsOut = join(outputDir, "screenshots");
  mkdirSync(screenshotsOut, { recursive: true });
  const screenshotsSource = join(sourceDir, "screenshots");
  const screenshotFiles = existsSync(screenshotsSource)
    ? copyTree(screenshotsSource, screenshotsOut)
    : [];

  writeFileSync(join(outputDir, "dossier.json"), buildDossier(outputDir, {text_max_bytes:163840,screenshots:{max:4,max_bytes:262144},game_max_files:993,game_max_bytes:50331648,game_path_max_bytes:1000}));
  console.log(`BotArena written to ${outputDir}:`);
  for (const file of [...gameFiles, ...screenshotFiles, join(outputDir, "dossier.json")]) {
    console.log("  " + file);
  }
}

main();
