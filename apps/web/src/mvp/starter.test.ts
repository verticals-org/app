// Run with: node --test apps/web/src/mvp/starter.test.ts
// The wiring from each route to its starter script (VER-132): the route's own page file, rendered as
// the server renders it, down through `MarketStarter` and `starterScript`. Only what a page cannot
// load outside Next is stood in for: the env, each screen, and `next/navigation`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

import { starter, tradeStarter } from "./data/starter.ts";

const API = "https://api.test";
/** Two receipt markets as RECEIPTS pairs them: SpaceX's and Alphabet's. */
const PAIRS = [
  ["A".repeat(44), "SPCX"],
  ["B".repeat(44), "GOOGL"],
] as const;
const MARKETS = PAIRS.map(([market]) => market);
const ENV = {
  DATA_MODE: "real",
  API_URL: API,
  CLUSTER: "devnet",
  SPLITS: "",
  RECEIPTS: PAIRS.map((pair) => pair.join(":")).join(","),
};

/** A module made of `source`. */
const made = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
/** What stands in for a module a page cannot load here. A screen draws nothing. */
const STAND_INS: Record<string, string> = {
  "@/env": made(`export const ENV = ${JSON.stringify(ENV)};`),
  "next/navigation": made(`export const notFound = () => { throw new Error("not found"); };`),
  ...Object.fromEntries(
    ["Trade", "Discover", "Earn"].map((screen) => [
      `@/mvp/${screen.toLowerCase()}`,
      made(`export const ${screen} = () => null;`),
    ]),
  ),
};
const src = new URL("../", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (STAND_INS[specifier]) return { url: STAND_INS[specifier], shortCircuit: true };
    // The app's `@/` is its `src` folder: a `.ts` file, or a `.tsx` one.
    if (!specifier.startsWith("@/")) return next(specifier, context);
    try {
      return next(new URL(`${specifier.slice(2)}.ts`, src).href, context);
    } catch {
      return next(new URL(`${specifier.slice(2)}.tsx`, src).href, context);
    }
  },
  // Node reads `.ts` by itself. A `.tsx` file's JSX is compiled as the app's tsconfig says.
  load(url, context, next) {
    if (!url.endsWith(".tsx")) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});

const { renderToStaticMarkup } = await import("react-dom/server");
/** The route's page file, rendered to the HTML the server sends. */
async function html(route: string, params?: { id: string }) {
  const file = pathToFileURL(fileURLToPath(new URL(`app/(mvp)/${route}page.tsx`, src))).href;
  const { default: Page } = await import(file);
  return renderToStaticMarkup(await Page({ params: Promise.resolve(params) }));
}
const script = (source: string) => `<script type="text/javascript">${source}</script>`;

test("the Trade route's HTML carries the starter of its own page: the script `tradeStarter` gives for the route's id (VER-132)", async () => {
  // SpaceX's second vertical by its own id, and Alphabet's first by its place.
  for (const id of ["XAI", "GOOGL-1"]) {
    const own = tradeStarter(API, PAIRS, id);
    assert.notEqual(own, starter(API, MARKETS));
    assert.equal(await html("trade/[id]/", { id }), script(own), id);
  }
});

test("the Trade route of an id its starter cannot place carries the starter every page had before (VER-132)", async () => {
  for (const id of ["NOPE", "STAR-old"])
    assert.equal(await html("trade/[id]/", { id }), script(starter(API, MARKETS)), id);
});

test("Discover's route carries its own starter, with each market's overview, and Earn's the plain one (VER-132)", async () => {
  assert.equal(await html(""), script(starter(API, MARKETS, true)));
  assert.equal(await html("earn/"), script(starter(API, MARKETS)));
});
