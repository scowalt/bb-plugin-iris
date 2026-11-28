#!/usr/bin/env node
// Release drift: what a release must keep in step with the code, checked without bb or a network.
//   1. The component count: README.md (its headline and each family's list) and the built site
//      (site-dist/index.html) match CATALOG.
//   2. The atlas: every component has a dark and a light shot in docs/atlas/, and none is left over.
//   3. Chunks: every file dist/chunks/manifest.json lists exists, and every entry build-chunks.mjs
//      builds is in it. With --check-chunks it rebuilds the chunks and fails when the manifest
//      changed (stale dist/chunks); it refuses to run over uncommitted chunk changes.
//   4. Dependencies: every direct dependency in package.json is used, and every package the
//      plugin's own source imports is declared.
//
//   npx tsx scripts/check-release-drift.mjs                  run checks 1, 2, 4 and the cheap half of 3
//   npx tsx scripts/check-release-drift.mjs --check-chunks   also rebuild the chunks and compare
//   npx tsx scripts/check-release-drift.mjs --skip-site      when site-dist/ isn't built
//
// It runs under tsx because CATALOG is TypeScript. Exits 1 and lists every drift it found.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG } from "../core/catalog/index.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const problems = [];
const notes = [];
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" });

// ---------- 1. component counts ----------
const total = CATALOG.length;
const families = new Map();
for (const c of CATALOG) families.set(c.group, [...(families.get(c.group) ?? []), c.name]);
{
  const readme = read("README.md");
  for (const m of readme.matchAll(/\*\*(\d+) components\.\*\*/g)) if (Number(m[1]) !== total) problems.push(`README.md says ${m[1]} components; CATALOG has ${total}`);
  if (!/\*\*\d+ components\.\*\*/.test(readme)) problems.push("README.md has no **N components.** headline to check");
  const listed = new Map([...readme.matchAll(/<summary><b>([^<]+)<\/b> · (\d+) components?: ([^<]+)<\/summary>/g)].map((m) => [m[1], { count: Number(m[2]), names: m[3].split(",").map((s) => s.trim()) }]));
  for (const [family, names] of families) {
    const row = listed.get(family);
    if (!row) problems.push(`README.md has no list for the ${family} family`);
    else if (row.count !== names.length || row.names.join(",") !== names.join(",")) problems.push(`README.md lists ${family} as ${row.count}: ${row.names.join(", ")}; CATALOG has ${names.length}: ${names.join(", ")}`);
  }
  for (const family of listed.keys()) if (!families.has(family)) problems.push(`README.md lists a ${family} family that CATALOG doesn't have`);
}
if (!args.has("--skip-site")) {
  const file = path.join(root, "site-dist", "index.html");
  if (!existsSync(file)) problems.push("site-dist/index.html is missing: run node scripts/build-site.mjs first, or pass --skip-site");
  else for (const m of readFileSync(file, "utf8").matchAll(/(\d+) components/g)) if (Number(m[1]) !== total) problems.push(`site-dist/index.html says ${m[1]} components; CATALOG has ${total}`);
}

// ---------- 2. atlas ----------
for (const theme of ["dark", "light"]) {
  const dir = path.join(root, "docs", "atlas", theme);
  const shots = new Set(existsSync(dir) ? readdirSync(dir).filter((f) => /\.(webp|png)$/.test(f)).map((f) => f.replace(/\.[^.]+$/, "")) : []);
  const missing = CATALOG.map((c) => c.name).filter((n) => !shots.has(n));
  const extra = [...shots].filter((n) => !CATALOG.some((c) => c.name === n));
  if (missing.length) problems.push(`docs/atlas/${theme} has no shot of ${missing.join(", ")}`);
  if (extra.length) problems.push(`docs/atlas/${theme} has shots of components CATALOG doesn't have: ${extra.join(", ")}`);
}

// ---------- 3. chunks ----------
const manifestPath = path.join("dist", "chunks", "manifest.json");
function checkManifest() {
  const manifest = JSON.parse(read(manifestPath));
  for (const [file, bytes] of Object.entries(manifest.files ?? {})) {
    const p = path.join(root, "dist", "chunks", file);
    if (!existsSync(p)) problems.push(`dist/chunks/${file} is in the manifest but missing`);
    else if (readFileSync(p).length !== bytes) problems.push(`dist/chunks/${file} is ${readFileSync(p).length} bytes; the manifest says ${bytes}`);
  }
  for (const group of ["entries", "styles", "samples"]) for (const [name, file] of Object.entries(manifest[group] ?? {})) if (!(file in (manifest.files ?? {}))) problems.push(`dist/chunks manifest ${group}.${name} names ${file}, which it doesn't list`);
  const entries = /const ENTRIES = (\{[^\n]*\});/.exec(read("scripts/build-chunks.mjs"))?.[1];
  const names = entries ? [...entries.matchAll(/(?:"([^"]+)"|([\w-]+)):\s*"/g)].map((m) => m[1] ?? m[2]) : [];
  if (!names.length) problems.push("couldn't read ENTRIES from scripts/build-chunks.mjs");
  for (const n of names) if (!manifest.entries?.[n]) problems.push(`dist/chunks has no "${n}" entry; scripts/build-chunks.mjs builds one (run node scripts/build-chunks.mjs)`);
}
checkManifest();
if (args.has("--check-chunks")) {
  if (git("status", "--porcelain", "--", "dist/chunks").trim()) problems.push("dist/chunks has uncommitted changes; commit or restore them before --check-chunks");
  else {
    execFileSync(process.execPath, [path.join(root, "scripts", "build-chunks.mjs")], { cwd: root, stdio: "ignore" });
    // The manifest names every file by its content hash and size, so it changes exactly when a chunk does.
    const diff = git("diff", "--stat", "--", manifestPath).trim();
    if (diff) {
      problems.push(`dist/chunks is stale: rebuilding changed ${manifestPath}; commit the rebuilt chunks`);
      notes.push(git("diff", "--", manifestPath).split("\n").filter((l) => /^[+-]\s/.test(l)).slice(0, 20).join("\n"));
    } else notes.push("dist/chunks matches a fresh build");
    checkManifest();
  }
}

// ---------- 4. dependencies ----------
{
  const pkg = JSON.parse(read("package.json"));
  const declared = { ...pkg.dependencies, ...pkg.devDependencies };
  const tracked = git("ls-files").split("\n").filter((f) => f && !/^(dist|site-dist|node_modules)\//.test(f) && !/(^|\/)package(-lock)?\.json$/.test(f) && /\.(m?[jt]sx?|css|html|sh|ya?ml)$/.test(f) && existsSync(path.join(root, f)));
  const texts = new Map(tracked.map((f) => [f, readFileSync(path.join(root, f), "utf8")]));
  const scripts = Object.values(pkg.scripts ?? {}).join("\n");
  const pkgName = (spec) => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);
  // A package counts as used when source imports it, a script or file calls its binary, or a path names it.
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  // The binaries a package installs (typescript installs tsc), read from its own package.json.
  const binaries = (name) => {
    try {
      const bin = JSON.parse(readFileSync(path.join(root, "node_modules", name, "package.json"), "utf8")).bin;
      return typeof bin === "string" ? [name.split("/").pop()] : Object.keys(bin ?? {});
    } catch {
      return [];
    }
  };
  const usedIn = (name) => {
    const esc = escape(name);
    const spec = new RegExp(`(?:from|import|import\\(|require\\()\\s*["'\`]${esc}(?:/[^"'\`]*)?["'\`]|node_modules/${esc}/|\\.bin/${esc}\\b`);
    const bins = [name, ...binaries(name)].map(escape).join("|");
    const bin = new RegExp(`(^|[\\s;&|(])(npx\\s+)?(${bins})(\\s|$)`, "m");
    if (bin.test(scripts) || spec.test(scripts)) return true;
    for (const t of texts.values()) if (spec.test(t)) return true;
    return false;
  };
  const unused = Object.keys(declared).filter((name) => {
    if (name.startsWith("@types/")) {
      const base = name.slice(7).replace(/^(.+)__(.+)$/, "@$1/$2");
      // Types for Node and React come with the toolchain and bb's runtime; the rest follow their package.
      return !["node", "react", "react-dom"].includes(base) && !usedIn(base);
    }
    return !usedIn(name);
  });
  if (unused.length) problems.push(`package.json declares dependencies nothing uses: ${unused.join(", ")}`);
  // The plugin's own source (not tests, whose strings name made-up packages). React and react-dom
  // come with bb (the SDK's peers); the rest are aliases and esbuild's virtual modules.
  const provided = new Set(["react", "react-dom", "iris", "@iris/ui", "iris-shared-host"]);
  const builtins = new Set(builtinModules);
  const missing = new Map();
  for (const [file, text] of texts) {
    if (!/\.m?[jt]sx?$/.test(file) || file.startsWith("tests/")) continue;
    for (const m of text.matchAll(/^\s*(?:import|export)\s[^;]*?\bfrom\s*["']([^"'.][^"']*)["']|^\s*import\s*["']([^"'.][^"']*)["']/gm)) {
      const spec = m[1] ?? m[2];
      if (spec.startsWith("node:") || spec.startsWith("@/") || spec.startsWith("virtual:") || builtins.has(spec)) continue;
      const name = pkgName(spec);
      if (!declared[name] && !provided.has(name)) missing.set(name, [...(missing.get(name) ?? []), file]);
    }
  }
  for (const [name, files] of missing) problems.push(`${name} is imported (${[...new Set(files)].slice(0, 3).join(", ")}) but not in package.json`);
}

for (const n of notes) console.log(n);
problems.splice(0, problems.length, ...new Set(problems));
if (problems.length) {
  console.error(`Release drift (${problems.length}):\n${problems.map((p) => `- ${p}`).join("\n")}`);
  process.exit(1);
}
console.log(`No release drift: ${total} components in README and the site, ${total * 2} atlas shots, chunks and dependencies in step.`);
