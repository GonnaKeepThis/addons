// Unit tests see every feature, parked ones included (apps/extension/lib/parked.ts):
// their code stays and keeps being tested. lib/parked.test.ts checks the parked build.
(globalThis as { __GK_UNPARK__?: string }).__GK_UNPARK__ = "all";

// No unit test reads the real Reddit: it is a shared, rate-limited service, and
// `pnpm land` runs on a person's computer, from their address. A test that needs
// an answer from Reddit fakes its own fetch.
const realFetch = globalThis.fetch;
if (realFetch) {
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let host = "";
    try {
      host = new URL(url, globalThis.location?.href ?? "http://localhost/").hostname;
    } catch {
      // Not an address: the real fetch says so.
    }
    if (/(^|\.)(reddit\.com|redd\.it|redditmedia\.com|redditstatic\.com)$/.test(host)) {
      return Promise.reject(new TypeError(`unit tests do not read ${host}; fake fetch in the test`));
    }
    return realFetch(input, init);
  };
}
