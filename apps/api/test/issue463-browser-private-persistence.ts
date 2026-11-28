import { expect } from "vitest";

interface PageProbe {
  evaluate(
    probe: (privateText: string) => Promise<boolean>,
    privateText: string,
  ): Promise<boolean>;
}

/**
 * Checks the mounted Chromium origin after a real Guest submit or Management
 * disclosure. Only a boolean crosses back to Node: never return cache bodies,
 * browser state or private text as evidence.
 */
export async function verifyIssue463NoPrivateBrowserPersistence(
  page: PageProbe,
  privateText: string,
): Promise<void> {
  const safe = await page.evaluate(async (text) => {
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
    if (leaked(browser.location.href)) return false;
    for (const store of [browser.localStorage, browser.sessionStorage]) {
      for (let index = 0; index < store.length; index++) {
        const key = store.key(index);
        if (leaked(key) || (key !== null && leaked(store.getItem(key)))) return false;
      }
    }
    if (!browser.caches || !browser.indexedDB?.databases) return false;
    if ((await browser.indexedDB.databases()).length !== 0) return false;
    const cacheNames = await browser.caches.keys();
    if (cacheNames.length > 8) return false;
    let entries = 0;
    for (const name of cacheNames) {
      if (leaked(name)) return false;
      const cache = await browser.caches.open(name);
      for (const request of await cache.keys()) {
        if (++entries > 32 || leaked(request.url)) return false;
        const response = await cache.match(request);
        if (!response) return false;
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
            if (!value) return false;
            bytes += value.byteLength;
            if (bytes > 65_536) {
              await reader.cancel();
              return false;
            }
            const fragment = trailing + decoder.decode(value, { stream: true });
            if (leaked(fragment)) return false;
            trailing = fragment.slice(-overlap);
          }
        } finally {
          reader.releaseLock();
        }
      }
    }
    return true;
  }, privateText);
  expect(safe).toBe(true);
}
