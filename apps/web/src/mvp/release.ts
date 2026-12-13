// An open tab picks up a new release by itself (VER-134): when it comes back from being hidden it
// reads the deployed build's id, and reloads if that is not the build it runs.

// The seam any form or prompt uses to say "do not reload now".
const holds = new Set<symbol>();

/** Holds reloads back until the function returned runs: a form with input, an open wallet prompt. */
export function holdReload() {
  const hold = Symbol();
  holds.add(hold);
  return () => void holds.delete(hold);
}

/** True while anything holds reloads back. */
export const reloadHeld = () => holds.size > 0;

/** Keeps the hold with the operation when the UI that started it closes. */
export async function withReloadHeld<T>(run: () => Promise<T>): Promise<T> {
  const release = holdReload();
  try {
    return await run();
  } finally {
    release();
  }
}

/** What the watch needs from the page. Tests stub every one. */
export type ReleasePage = {
  /** The id of the build this page runs. */
  builtId: string;
  /** Reads the id of the build deployed now. It rejects when the read fails. */
  readDeployedId: () => Promise<string>;
  reload: () => void;
  isHidden: () => boolean;
  /** Calls `listener` when the tab goes hidden or comes back, until the function returned runs. */
  onVisibilityChange: (listener: () => void) => () => void;
  /** True while a reload would lose something. */
  isBusy: () => boolean;
  /** The tab's sessionStorage: it outlives a reload. */
  storage: {
    getItem: (key: string) => string | null;
    setItem: (key: string, value: string) => void;
  };
};

/** Where the web app itself answers with the id of the build deployed now. */
const BUILD_ID_PATH = "/build.json";

/** How long the id read waits for an answer. */
const READ_TIMEOUT_MS = 5_000;

/**
 * Reads the id of the build deployed now, and rejects on anything else. The request has no `dpl`
 * query, no `x-deployment-id` header and no cookie, which are the three ways Vercel's skew
 * protection pins a request to the deployment a page loaded from: so the newest deployment answers.
 * `no-store` keeps the browser's cache out of it.
 */
export async function readBuildId(fetcher: typeof fetch, timeoutMs = READ_TIMEOUT_MS) {
  const response = await fetcher(BUILD_ID_PATH, {
    cache: "no-store",
    credentials: "omit",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`build id: ${response.status}`);
  const { id }: { id?: unknown } = await response.json();
  if (typeof id !== "string" || !id) throw new Error("build id: none in the answer");
  return id;
}

const RELOADED_KEY = "vx.release.reloaded";

/** The builds this tab has already reloaded for: none when its storage cannot say. */
function reloadedFor(storage: ReleasePage["storage"]): string[] {
  try {
    const ids: unknown = JSON.parse(storage.getItem(RELOADED_KEY) ?? "[]");
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

/** Notes that the tab reloads for `id`. False when the note did not stick: storage is blocked. */
function noteReload(storage: ReleasePage["storage"], id: string, before: string[]) {
  try {
    storage.setItem(RELOADED_KEY, JSON.stringify([...before, id]));
  } catch {
    return false;
  }
  return reloadedFor(storage).includes(id);
}

/** Watches for a new release until the function returned runs. */
export function watchRelease(page: ReleasePage) {
  let visibilityChange = 0;
  const check = async () => {
    // Held: it asks again the next time the tab comes back from hidden.
    if (page.isBusy()) return;
    const startedOn = visibilityChange;
    let deployed: string;
    try {
      deployed = await page.readDeployedId();
    } catch {
      // No answer, no reload, and nothing shown: the next return from hidden asks again.
      return;
    }
    if (startedOn !== visibilityChange) return;
    if (deployed === page.builtId) return;
    // The answer took a while: input typed since holds it, and a tab hidden again waits to be back.
    if (page.isHidden() || page.isBusy()) return;
    // One reload for each new build, so a stale page cache that hands the old build back cannot
    // make the tab loop. A tab that cannot remember its reload does not make it.
    const before = reloadedFor(page.storage);
    if (before.includes(deployed)) return;
    if (!noteReload(page.storage, deployed, before)) return;
    page.reload();
  };
  const unsubscribe = page.onVisibilityChange(() => {
    visibilityChange += 1;
    if (!page.isHidden()) void check();
  });
  return () => {
    visibilityChange += 1;
    unsubscribe();
  };
}
