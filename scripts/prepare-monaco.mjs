import { cpSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Keep Monaco's lazy AMD loader and workers local in both Vite and Tauri.
// The desktop dependency pins the editor version; no runtime CDN is needed.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "apps/desktop/package.json"));
const source = path.join(path.dirname(require.resolve("monaco-editor/package.json")), "min/vs");
const destination = path.join(root, "apps/desktop/public/monaco/vs");
mkdirSync(destination, { recursive: true });
cpSync(source, destination, { recursive: true });

// The AMD loader creates a fresh, unreleased Blob URL for every worker.
// Route named classic workers straight to this installation's bundled assets.
const workers = {};
for (const name of readdirSync(path.join(source, "assets"))) {
  const match = /^(css|editor|html|json|ts)\.worker-[\w-]+\.js$/.exec(name);
  if (match) workers[match[1]] = "./assets/" + name;
}
for (const kind of ["css", "editor", "html", "json", "ts"]) {
  if (!workers[kind]) throw new Error("Missing local Monaco worker " + kind);
}
writeFileSync(path.join(destination, "worker.js"), `
const workers = ${JSON.stringify(workers)};
const aliases = { javascript: "ts", typescript: "ts", less: "css", scss: "css", handlebars: "html", razor: "html" };
importScripts(workers[aliases[self.name] || self.name] || workers.editor);
`);
