// Bundles each page's TypeScript and inlines it into one self-contained HTML file in dist/.
import { build, context } from "esbuild";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pages = [
  { html: "src/preview/preview.html", entry: "src/preview/main.ts", out: "dist/preview.html" },
  { html: "src/game/game.html", entry: "src/game/main.ts", out: "dist/game.html" },
];
const watch = process.argv.includes("--watch");

async function inline(page, js) {
  const html = await readFile(resolve(root, page.html), "utf8");
  // A literal "</script" inside the bundle would end the inline script early.
  const safe = js.replace(/<\/script/gi, "<\\/script");
  const out = html.replace("<!-- BUNDLE -->", () => `<script>\n${safe}\n</script>`);
  await mkdir(dirname(resolve(root, page.out)), { recursive: true });
  await writeFile(resolve(root, page.out), out);
  console.log(`wrote ${page.out} (${(out.length / 1024).toFixed(0)} KB)`);
}

for (const page of pages) {
  const options = {
    entryPoints: [resolve(root, page.entry)],
    bundle: true,
    format: "iife",
    target: "es2022",
    minify: !watch,
    write: false,
    logLevel: "warning",
  };
  if (watch) {
    const ctx = await context({
      ...options,
      plugins: [{ name: "inline", setup(b) { b.onEnd((r) => r.outputFiles && inline(page, r.outputFiles[0].text)); } }],
    });
    await ctx.watch();
  } else {
    const result = await build(options);
    await inline(page, result.outputFiles[0].text);
  }
}
