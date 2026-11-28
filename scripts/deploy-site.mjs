#!/usr/bin/env node
// Publishes site-dist/ as the whole gh-pages branch in one commit with no parent, so the branch
// never grows: each release replaces the site instead of stacking another copy of app.js on the
// last one. It writes the commit with git plumbing into a temporary index (your working tree, index
// and branches stay as they are), then, with --push, moves origin's gh-pages to it.
//
//   node scripts/deploy-site.mjs                 build site-dist/ and make the commit; push nothing
//   node scripts/deploy-site.mjs --push          then replace origin/gh-pages with it
//   node scripts/deploy-site.mjs --no-build      use the site-dist/ already built
//
// The push replaces the branch's history (--force-with-lease against the gh-pages it last saw), so
// it is for the release step that owns the site. GitHub Pages serves the branch as before.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const site = path.join(root, "site-dist");
const args = new Set(process.argv.slice(2));
const BRANCH = "gh-pages";

const git = (a, env = {}, input) => execFileSync("git", a, { cwd: root, encoding: "utf8", env: { ...process.env, ...env }, input }).trim();

if (!args.has("--no-build")) execFileSync(process.execPath, [path.join(root, "scripts", "build-site.mjs")], { cwd: root, stdio: "inherit" });
if (!existsSync(path.join(site, "index.html"))) throw new Error("site-dist/index.html is missing; build the site first");

/** Every file under dir, as paths relative to it with "/" separators. */
function files(dir, prefix = "") {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    // Finder and editor litter never ships (this plumbing doesn't read .gitignore).
    if (name === ".DS_Store" || name === "Thumbs.db") return [];
    return statSync(full).isDirectory() ? files(full, rel) : [rel];
  });
}

const index = path.join(tmpdir(), `iris-pages-index-${process.pid}`);
const env = { GIT_INDEX_FILE: index };
let bytes = 0;
try {
  const list = files(site);
  // GitHub Pages would run Jekyll on the branch without this marker.
  const entries = list.includes(".nojekyll") ? [] : [`100644 ${git(["hash-object", "-w", "--stdin"], {}, "")}\t.nojekyll`];
  for (const rel of list) {
    const full = path.join(site, rel);
    bytes += statSync(full).size;
    entries.push(`100644 ${git(["hash-object", "-w", "--", full])}\t${rel}`);
  }
  git(["update-index", "--index-info"], env, `${entries.join("\n")}\n`);
  const tree = git(["write-tree"], env);
  const version = JSON.parse(git(["show", "HEAD:package.json"])).version;
  const commit = git(["commit-tree", tree, "-m", `Site for Iris ${version}`]);
  console.log(`site commit ${commit}: ${list.length} files, ${(bytes / 1024 / 1024).toFixed(1)} MB, no parent`);
  if (!args.has("--push")) {
    console.log(`Not pushed. To publish: node scripts/deploy-site.mjs --push`);
  } else {
    let seen = "";
    try {
      // FETCH_HEAD is what origin has now, whatever this clone's fetch refspec tracks.
      git(["fetch", "origin", `refs/heads/${BRANCH}`]);
      seen = git(["rev-parse", "FETCH_HEAD"]);
    } catch {
      seen = "";
    }
    if (seen && git(["rev-parse", `${seen}^{tree}`]) === tree) console.log(`origin/${BRANCH} already serves this site; nothing to push`);
    else {
      git(["push", `--force-with-lease=${BRANCH}:${seen}`, "origin", `${commit}:refs/heads/${BRANCH}`]);
      console.log(`origin/${BRANCH} is now ${commit} (was ${seen || "missing"})`);
    }
  }
} finally {
  rmSync(index, { force: true });
}
