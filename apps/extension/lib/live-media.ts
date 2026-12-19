/**
 * Originals of animated items, loaded while one is hovered or selected so the
 * grid can play it, and kept for a few more hovers. A grid at rest shows only
 * stills; this is what makes one cell move at a time without re-reading (or,
 * for link-only items, re-downloading) the file each time the pointer passes.
 *
 * Loads for the same key share one request. A key whose load failed is not
 * retried until clear(), so a gone source is asked once per page, not once
 * per hover.
 */
export class LiveCache<T> {
  readonly #ready = new Map<string, T>();
  readonly #pending = new Map<string, Promise<T | undefined>>();
  readonly #failed = new Set<string>();
  #generation = 0;

  constructor(
    private readonly load: (key: string) => Promise<T | undefined>,
    private readonly dispose: (value: T) => void = () => {},
    private readonly size = 8,
  ) {}

  /** The value if it is already loaded, without starting a load. */
  peek(key: string): T | undefined {
    return this.#ready.get(key);
  }

  get(key: string): Promise<T | undefined> {
    const ready = this.#ready.get(key);
    if (ready !== undefined) {
      // Most recently used goes last; eviction takes the first.
      this.#ready.delete(key);
      this.#ready.set(key, ready);
      return Promise.resolve(ready);
    }
    if (this.#failed.has(key)) return Promise.resolve(undefined);
    const pending = this.#pending.get(key);
    if (pending) return pending;
    const generation = this.#generation;
    const loading = this.load(key)
      .catch(() => undefined)
      .then((value) => {
        if (generation !== this.#generation) {
          if (value !== undefined) this.dispose(value);
          return undefined;
        }
        this.#pending.delete(key);
        if (value === undefined) {
          this.#failed.add(key);
          return undefined;
        }
        this.#ready.set(key, value);
        while (this.#ready.size > this.size) {
          const [oldest, old] = this.#ready.entries().next().value!;
          this.#ready.delete(oldest);
          this.dispose(old);
        }
        return value;
      });
    this.#pending.set(key, loading);
    return loading;
  }

  /** Drops everything; loads still running are disposed when they land. */
  clear(): void {
    this.#generation += 1;
    for (const value of this.#ready.values()) this.dispose(value);
    this.#ready.clear();
    this.#pending.clear();
    this.#failed.clear();
  }
}

/** Animated pictures and videos: the kinds worth playing on hover. */
export const isMoving = (media: { animated: boolean; mimeType: string }) => media.animated || media.mimeType.startsWith("video/");

/** Whether the user asked the system for less motion. */
export const prefersReducedMotion = (win: Window | undefined = globalThis.window) =>
  !!win?.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
