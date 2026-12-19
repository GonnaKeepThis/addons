import { platform } from "../platform";

/** The orders every picker offers: Top (sections), Newest, Most used, Last used. */
export const PICKER_ORDERS = ["top", "newest", "most-used", "last-used"] as const;
export type PickerOrder = (typeof PICKER_ORDERS)[number];

/**
 * The order last chosen in any picker (in-page, popup, sidebar), so one
 * choice holds in all of them. Kept in storage.local: the page never sees it.
 */
export interface PickerOrderStore {
  read(): Promise<PickerOrder | undefined>;
  write(order: PickerOrder): Promise<void>;
}

export const ORDER_KEY = "gonnakeepthis:picker-order";

const isOrder = (v: unknown): v is PickerOrder => typeof v === "string" && (PICKER_ORDERS as readonly string[]).includes(v);

export function storedOrder(): PickerOrderStore {
  return {
    async read() {
      const v = (await platform().storage.get(ORDER_KEY))[ORDER_KEY];
      return isOrder(v) ? v : undefined;
    },
    async write(order) {
      await platform().storage.set({ [ORDER_KEY]: order });
    },
  };
}

/** For tests and contexts without extension storage: remembered while the worker lives. */
export function memoryOrder(): PickerOrderStore {
  let order: PickerOrder | undefined;
  return {
    read: async () => order,
    async write(next) {
      order = next;
    },
  };
}
