import assert from "node:assert/strict";
import { test } from "node:test";

import {
  holdReload,
  readBuildId,
  type ReleasePage,
  reloadHeld,
  watchRelease,
  withReloadHeld,
} from "./release.ts";

test("each pending operation holds reloads until it fulfills or rejects", async () => {
  const first = Promise.withResolvers<string>();
  const second = Promise.withResolvers<string>();
  const done = withReloadHeld(() => first.promise);
  const failed = withReloadHeld(() => second.promise);
  assert.equal(reloadHeld(), true);

  first.resolve("filled");
  assert.equal(await done, "filled");
  assert.equal(reloadHeld(), true, "the second operation is still pending");

  const error = new Error("Declined");
  second.reject(error);
  await assert.rejects(failed, (reason) => reason === error);
  assert.equal(reloadHeld(), false);
});

/** What a tab keeps across its own reloads: sessionStorage, in memory. */
function memory(): ReleasePage["storage"] {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
}

/**
 * One load of the page in a tab: built as `built`, in view, with `deployed` what the site answers.
 * Passing the last page's `storage` makes it the same tab after a reload.
 */
function page({
  built = "build-1",
  deployed = "build-1",
  storage = memory(),
}: { built?: string; deployed?: string; storage?: ReleasePage["storage"] } = {}) {
  const listeners = new Set<() => void>();
  const tab = {
    storage,
    deployed,
    hidden: false,
    reads: 0,
    reloads: 0,
    /** The id read: a test swaps it for one that fails or never answers. */
    read: async () => tab.deployed,
    /** Lets the id read and what follows it finish. */
    settle: () => new Promise((resolve) => setImmediate(resolve)),
    async hide() {
      tab.hidden = true;
      listeners.forEach((listener) => listener());
      await tab.settle();
    },
    async show() {
      tab.hidden = false;
      listeners.forEach((listener) => listener());
      await tab.settle();
    },
    stop: () => {},
  };
  tab.stop = watchRelease({
    builtId: built,
    readDeployedId: () => {
      tab.reads += 1;
      return tab.read();
    },
    reload: () => void (tab.reloads += 1),
    isHidden: () => tab.hidden,
    onVisibilityChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isBusy: reloadHeld,
    storage,
  });
  return tab;
}

test("a tab that comes back from hidden with a newer build deployed reloads once", async () => {
  const tab = page({ built: "build-1", deployed: "build-2" });
  await tab.hide();
  assert.equal(tab.reloads, 0, "going hidden reloads nothing");
  await tab.show();
  assert.equal(tab.reads, 1, "one read of the deployed id");
  assert.equal(tab.reloads, 1);
});

test("a tab does not reload when the deployed build is the one it runs", async () => {
  const tab = page({ built: "build-1", deployed: "build-1" });
  await tab.hide();
  await tab.show();
  assert.equal(tab.reads, 1);
  assert.equal(tab.reloads, 0);
});

test("a tab that stays in view is never reloaded, and reads nothing", async () => {
  const tab = page({ built: "build-1", deployed: "build-2" });
  await tab.settle();
  assert.equal(tab.reads, 0);
  assert.equal(tab.reloads, 0);
});

test("a check that fails does nothing, and the next return checks again", async () => {
  const tab = page({ built: "build-1", deployed: "build-2" });
  const read = tab.read;
  // node:test fails this test if the rejection escapes the watch.
  tab.read = () => Promise.reject(new Error("offline"));
  await tab.hide();
  await tab.show();
  assert.equal(tab.reloads, 0);

  tab.read = read;
  await tab.hide();
  await tab.show();
  assert.equal(tab.reloads, 1);
});

test("a tab does not reload while an order form holds input, and reloads on the next return once it is empty", async () => {
  const tab = page({ built: "build-1", deployed: "build-2" });
  // The order form, as an amount is typed.
  const emptied = holdReload();
  await tab.hide();
  await tab.show();
  assert.equal(tab.reloads, 0);
  assert.equal(tab.reads, 0, "a held tab does not ask");

  // Emptying the form reloads nothing by itself: the tab is in view.
  emptied();
  await tab.settle();
  assert.equal(tab.reloads, 0);

  await tab.hide();
  await tab.show();
  assert.equal(tab.reloads, 1);
});

test("a tab does not reload while a wallet prompt is open", async () => {
  const tab = page({ built: "build-1", deployed: "build-2" });
  // A phone's wallet app takes the screen to ask, and the tab comes back before it has answered.
  const answered = holdReload();
  await tab.hide();
  await tab.show();
  assert.equal(tab.reloads, 0);

  answered();
  await tab.hide();
  await tab.show();
  assert.equal(tab.reloads, 1);
});

test("a tab stays held until every form and prompt has let go", async () => {
  const tab = page({ built: "build-1", deployed: "build-2" });
  const emptied = holdReload();
  const answered = holdReload();
  answered();
  // Letting go twice lets go once.
  answered();
  await tab.hide();
  await tab.show();
  assert.equal(tab.reloads, 0);

  emptied();
  await tab.hide();
  await tab.show();
  assert.equal(tab.reloads, 1);
});

/** An id read that answers only when told to. */
function slowRead() {
  let answer = (_id: string) => {};
  const read = () => new Promise<string>((resolve) => (answer = resolve));
  return { read, answer: (id: string) => answer(id) };
}

test("a tab does not reload when input is typed while the id is being read", async () => {
  const tab = page({ built: "build-1" });
  const slow = slowRead();
  tab.read = slow.read;
  await tab.hide();
  await tab.show();
  const emptied = holdReload();
  slow.answer("build-2");
  await tab.settle();
  emptied();
  assert.equal(tab.reloads, 0);
});

test("a tab does not reload when it is hidden again before the id is read", async () => {
  const tab = page({ built: "build-1" });
  const slow = slowRead();
  tab.read = slow.read;
  await tab.hide();
  await tab.show();
  // Visibility has changed, but the browser has yet to dispatch the event.
  tab.hidden = true;
  slow.answer("build-2");
  await tab.settle();
  assert.equal(tab.reloads, 0);
});

test("an older answer is ignored after the tab returns again and finds its build current", async () => {
  const tab = page();
  const read = tab.read;
  const slow = slowRead();
  tab.read = slow.read;
  await tab.hide();
  await tab.show();

  tab.read = read;
  await tab.hide();
  await tab.show();
  slow.answer("build-2");
  await tab.settle();
  assert.equal(tab.reloads, 0);

  tab.deployed = "build-2";
  await tab.hide();
  await tab.show();
  assert.equal(tab.reloads, 1, "the obsolete answer did not consume this build's reload");
});

test("stopping the watcher discards an answer that is still pending", async () => {
  const tab = page();
  const slow = slowRead();
  tab.read = slow.read;
  await tab.hide();
  await tab.show();
  tab.stop();

  slow.answer("build-2");
  await tab.settle();
  assert.equal(tab.reloads, 0);
  assert.equal(tab.storage.getItem("vx.release.reloaded"), null);
});

test("after one reload for a build, the tab does not reload for it again, though a stale page cache gave it the old build back", async () => {
  const first = page({ built: "build-1", deployed: "build-2" });
  await first.hide();
  await first.show();
  assert.equal(first.reloads, 1);

  // The reloaded page, in the same tab: its storage is what the first one left.
  const second = page({ built: "build-1", deployed: "build-2", storage: first.storage });
  await second.hide();
  await second.show();
  await second.hide();
  await second.show();
  assert.equal(second.reads, 2, "it still asks");
  assert.equal(second.reloads, 0);

  // A build after that one gets its own single reload.
  second.deployed = "build-3";
  await second.hide();
  await second.show();
  assert.equal(second.reloads, 1);
  const third = page({ built: "build-1", deployed: "build-3", storage: first.storage });
  await third.hide();
  await third.show();
  assert.equal(third.reloads, 0);

  third.deployed = "build-2";
  await third.hide();
  await third.show();
  assert.equal(third.reloads, 0, "remember the earlier build after reloading for a later one");
});

test("malformed reload history is treated as empty", async () => {
  for (const malformed of ['["build-2"', '"build-2"', '{"id":"build-2"}', "null"]) {
    const storage = memory();
    storage.setItem("vx.release.reloaded", malformed);
    const tab = page({ deployed: "build-2", storage });
    await tab.hide();
    await tab.show();
    assert.equal(tab.reloads, 1);
    assert.equal(storage.getItem("vx.release.reloaded"), '["build-2"]');
  }
});

test("a tab whose storage cannot remember the reload does not reload", async () => {
  const blocked = {
    getItem(): string | null {
      throw new Error("storage is blocked");
    },
    setItem() {
      throw new Error("storage is blocked");
    },
  };
  const forgetful = { getItem: () => null, setItem() {} };
  for (const storage of [blocked, forgetful]) {
    const tab = page({ built: "build-1", deployed: "build-2", storage });
    await tab.hide();
    await tab.show();
    assert.equal(tab.reloads, 0);
  }
});

/** The site's answer to the id read. */
const answers =
  (body: string, status = 200): typeof fetch =>
  async () =>
    new Response(body, { status });

test("the id read is one no-store request that carries nothing to pin it to an old deployment", async () => {
  const asked: Parameters<typeof fetch>[] = [];
  const id = await readBuildId(async (...request) => {
    asked.push(request);
    return new Response('{"id":"build-2"}');
  });
  assert.equal(id, "build-2");
  assert.equal(asked.length, 1);
  const [url, init] = asked[0]!;
  // Vercel pins a request by a `dpl` query, an `x-deployment-id` header or a `__vdpl` cookie.
  assert.equal(url, "/build.json");
  assert.equal(init?.headers, undefined);
  assert.equal(init?.credentials, "omit");
  assert.equal(init?.cache, "no-store");
});

test("an answer that is not a build id is a failed check", async () => {
  for (const fetcher of [
    answers('{"id":"build-2"}', 500),
    answers("<!doctype html><title>Verticals</title>"),
    answers('{"build":"build-2"}'),
    answers('{"id":""}'),
    answers('{"id":2}'),
  ]) {
    await assert.rejects(readBuildId(fetcher));
    const tab = page({ built: "build-1" });
    tab.read = () => readBuildId(fetcher);
    await tab.hide();
    await tab.show();
    assert.equal(tab.reloads, 0);
  }
});

test("a check that times out does nothing, and the next return checks again", async () => {
  // A site that never answers: the request ends only when it is given up.
  const silent: typeof fetch = (_url, init) =>
    new Promise((_resolve, reject) =>
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)),
    );
  const tab = page({ built: "build-1", deployed: "build-2" });
  const read = tab.read;
  let gaveUp = false;
  tab.read = () => readBuildId(silent, 20).finally(() => (gaveUp = true));
  await tab.hide();
  await tab.show();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.ok(gaveUp, "the read is given up");
  assert.equal(tab.reloads, 0);

  tab.read = read;
  await tab.hide();
  await tab.show();
  assert.equal(tab.reloads, 1);
});

test("a build check uses a five-second timeout by default", async (t) => {
  const signal = new AbortController().signal;
  const timeout = t.mock.method(AbortSignal, "timeout", () => signal);
  await readBuildId(async (_url, init) => {
    assert.equal(init?.signal, signal);
    return new Response('{"id":"build-2"}');
  });
  assert.deepEqual(
    timeout.mock.calls.map(({ arguments: args }) => args),
    [[5_000]],
  );
});

test("a tab stops watching when told to", async () => {
  const tab = page({ built: "build-1", deployed: "build-2" });
  tab.stop();
  await tab.hide();
  await tab.show();
  assert.equal(tab.reads, 0);
  assert.equal(tab.reloads, 0);
});
