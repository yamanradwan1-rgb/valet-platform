interface PageProbe {
  evaluate(
    probe: (privateText: string) => Promise<string>,
    privateText: string,
  ): Promise<string>;
}

const failures = [
  "PAGE_EVALUATE_UNAVAILABLE", "PROBE_UNAVAILABLE",
  "PRIVATE_URL", "PRIVATE_LOCAL_STORAGE", "PRIVATE_SESSION_STORAGE",
  "CACHE_API_UNAVAILABLE", "INDEXEDDB_API_UNAVAILABLE",
  "INDEXEDDB_PRESENT", "CACHE_COUNT_LIMIT", "PRIVATE_CACHE_NAME",
  "CACHE_ENTRY_LIMIT", "PRIVATE_CACHE_URL", "CACHE_ENTRY_MISSING",
  "CACHE_BODY_LIMIT", "PRIVATE_CACHE_BODY", "CACHE_BODY_UNAVAILABLE",
] as const;
type FailureCode = (typeof failures)[number];

export class Issue463PrivatePersistenceError extends Error {
  constructor(readonly probeCode: FailureCode | "UNKNOWN_RESULT") {
    super("P7_SEC01_PERSISTENCE_" + probeCode);
    this.name = "Issue463PrivatePersistenceError";
  }
}

/**
 * Checks the mounted Chromium origin after a real Guest submit or Management
 * disclosure. Only a fixed result code crosses back to Node: never return
 * cache bodies, browser state or private text as evidence.
 */
export async function verifyIssue463NoPrivateBrowserPersistence(
  page: PageProbe,
  privateText: string,
): Promise<void> {
  const result = await page.evaluate(async (text) => {
    try {
    type Store = {
      length: number;
      key(index: number): string | null;
      getItem(key: string): string | null;
    };
    type CacheEntry = { url: string };
    type CachedResponse = {
      body: { getReader(): {
        read(): Promise<{ done: boolean; value?: Uint8Array }>;
        cancel(): Promise<void>;
        releaseLock(): void;
      } } | null;
    };
    const browser = globalThis as unknown as {
      location: { href: string };
      localStorage: Store;
      sessionStorage: Store;
      caches: {
        keys(): Promise<string[]>;
        open(name: string): Promise<{
          keys(): Promise<CacheEntry[]>;
          match(request: CacheEntry): Promise<CachedResponse | undefined>;
        }>;
      };
      indexedDB: { databases(): Promise<readonly { name?: string }[]> };
    };
    const patterns = [text, encodeURIComponent(text), JSON.stringify(text).slice(1, -1)];
    const leaked = (value: string | null) =>
      value !== null && patterns.some((pattern) => value.includes(pattern));
    if (leaked(browser.location.href)) return "PRIVATE_URL";
    for (const [kind, store] of [
      ["LOCAL", browser.localStorage],
      ["SESSION", browser.sessionStorage],
    ] as const) {
      for (let index = 0; index < store.length; index++) {
        const key = store.key(index);
        if (leaked(key) || (key !== null && leaked(store.getItem(key)))) {
          return kind === "LOCAL" ? "PRIVATE_LOCAL_STORAGE" : "PRIVATE_SESSION_STORAGE";
        }
      }
    }
    if (!browser.caches) return "CACHE_API_UNAVAILABLE";
    if (!browser.indexedDB?.databases) return "INDEXEDDB_API_UNAVAILABLE";
    if ((await browser.indexedDB.databases()).length !== 0) return "INDEXEDDB_PRESENT";
    const cacheNames = await browser.caches.keys();
    if (cacheNames.length > 8) return "CACHE_COUNT_LIMIT";
    let entries = 0;
    for (const name of cacheNames) {
      if (leaked(name)) return "PRIVATE_CACHE_NAME";
      const cache = await browser.caches.open(name);
      for (const request of await cache.keys()) {
        if (++entries > 32) return "CACHE_ENTRY_LIMIT";
        if (leaked(request.url)) return "PRIVATE_CACHE_URL";
        const response = await cache.match(request);
        if (!response) return "CACHE_ENTRY_MISSING";
        const reader = response.body?.getReader();
        if (!reader) continue;
        const decoder = new TextDecoder();
        const overlap = Math.max(...patterns.map((pattern) => pattern.length));
        let trailing = "";
        let bytes = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) return "CACHE_BODY_UNAVAILABLE";
            bytes += value.byteLength;
            if (bytes > 65_536) {
              await reader.cancel();
              return "CACHE_BODY_LIMIT";
            }
            const fragment = trailing + decoder.decode(value, { stream: true });
            if (leaked(fragment)) return "PRIVATE_CACHE_BODY";
            trailing = fragment.slice(-overlap);
          }
        } catch {
          return "CACHE_BODY_UNAVAILABLE";
        } finally {
          reader.releaseLock();
        }
      }
    }
    return "SAFE";
    } catch {
      return "PROBE_UNAVAILABLE";
    }
  }, privateText).catch(() => "PAGE_EVALUATE_UNAVAILABLE");
  if (result !== "SAFE") {
    const code = failures.find((item) => item === result) ?? "UNKNOWN_RESULT";
    // Throw only a fixed structural code, never the browser error or private data.
    throw new Issue463PrivatePersistenceError(code);
  }
}
