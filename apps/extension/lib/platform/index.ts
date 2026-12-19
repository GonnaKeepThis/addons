import type { KeyValueStore, Platform } from "./types";
import { webExtensionPlatform } from "./web-extension";

export type * from "./types";

let current: Platform | undefined;

/**
 * Where the product runs. Code that used to call `browser.*` directly asks
 * this instead, so a desktop shell can stand in later (lib/platform/types.ts).
 */
export function platform(): Platform {
  return (current ??= webExtensionPlatform(!!import.meta.env.FIREFOX));
}

/** Tests (and a future shell's entry point) put their own platform in place. */
export function setPlatform(p: Platform | undefined): void {
  current = p;
}

/**
 * Changes one stored value from what is stored now, with no other write in
 * between (PlatformStorage.update). `change` must not wait on anything;
 * returning `current` itself writes nothing.
 */
export async function updateValue<T>(key: string, change: (current: unknown) => T, store: Pick<KeyValueStore, "update"> = platform().storage): Promise<T> {
  let out!: T;
  await store.update(key, (got) => {
    const current = got[key];
    out = change(current);
    return out === current ? undefined : { [key]: out };
  });
  return out;
}
