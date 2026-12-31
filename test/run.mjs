// Runs the tests of the parts that need no Obsidian: node test/run.mjs [name]
import esbuild from "esbuild";
import { readdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "yarn-test-"));
const here = new URL(".", import.meta.url).pathname;
for (const f of readdirSync(here).filter((f) => f.endsWith(".test.ts") && (!process.argv[2] || f.includes(process.argv[2])))) {
	const out = join(dir, f.replace(/ts$/, "mjs"));
	await esbuild.build({ entryPoints: [join(here, f)], outfile: out, bundle: true, platform: "node", format: "esm", logLevel: "error" });
	await import(pathToFileURL(out).href);
}
