import { useCallback, useMemo, useRef, useState } from "react";

type Next<T> = T | ((v: T) => T);
const resolve = <T,>(next: Next<T>, cur: T): T => (typeof next === "function" ? (next as (v: T) => T)(cur) : next);

/**
 * A value with undo and redo. `set(v)` records a step; `preview(v)` changes
 * the value without one (while a handle is being dragged), and the next
 * `commit` records the whole drag as a single step.
 */
export function useHistory<T>(initial: T) {
  const present = useRef(initial);
  const past = useRef<T[]>([]);
  const future = useRef<T[]>([]);
  const anchor = useRef<T | undefined>(undefined);
  const [, render] = useState(0);
  const show = (value: T) => {
    present.current = value;
    render((n) => n + 1);
  };

  const api = useMemo(
    () => ({
      set(next: Next<T>) {
        const cur = present.current;
        const value = resolve(next, cur);
        const before = anchor.current ?? cur;
        anchor.current = undefined;
        if (value === before) return show(value);
        past.current.push(before);
        if (past.current.length > 200) past.current.shift();
        future.current = [];
        show(value);
      },
      preview(next: Next<T>) {
        if (anchor.current === undefined) anchor.current = present.current;
        show(resolve(next, present.current));
      },
      commit() {
        const before = anchor.current;
        anchor.current = undefined;
        if (before !== undefined && before !== present.current) {
          past.current.push(before);
          future.current = [];
        }
        render((n) => n + 1);
      },
      undo() {
        api.commit();
        const prev = past.current.pop();
        if (prev === undefined) return;
        future.current.push(present.current);
        show(prev);
      },
      redo() {
        const next = future.current.pop();
        if (next === undefined) return;
        past.current.push(present.current);
        show(next);
      },
      reset(value: T) {
        past.current = [];
        future.current = [];
        anchor.current = undefined;
        show(value);
      },
    }),
    [],
  );
  const get = useCallback(() => present.current, []);
  return { ...api, value: present.current, get, canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}
