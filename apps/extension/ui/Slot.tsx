import { extras } from "#gk-extras";
import type { ComponentType, ReactNode } from "react";
import type { SlotName, SlotProps, Slots } from "../lib/extras/types";

/** What `slots` puts in the place `name`, or null when nothing. */
export function renderSlot<K extends SlotName>(slots: Slots | undefined, name: K, props: SlotProps[K]): ReactNode {
  const Filled = slots?.[name] as ComponentType<object> | undefined;
  return Filled ? <Filled {...(props as object)} /> : null;
}

/** Whether this build puts anything in the place `name`, for a page that lays out around it. */
export const hasSlot = (name: SlotName): boolean => !!extras.ui?.slots?.[name];

/**
 * A named place in a page where a build's extras may add something
 * (lib/extras/types.ts SlotProps). Renders nothing in the public edition.
 */
export function Slot<K extends SlotName>(given: { name: K } & SlotProps[K]): ReactNode {
  const { name, ...props } = given as unknown as { name: K };
  return renderSlot(extras.ui?.slots, name, props as SlotProps[K]);
}
