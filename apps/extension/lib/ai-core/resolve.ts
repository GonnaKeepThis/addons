import { agreedKey, type Connection, type Facts, localReady } from "./facts";
import { type ConnectionId, type JobId, JOBS, type LocalEngine, type Sends } from "./jobs";

/**
 * Which engine does a job on this device now. Pure: no clock, no network, no
 * storage, so every job on every kind of device is a line in one test.
 *
 * The law it keeps: down is silent, out is asked. Falling to a lesser engine
 * on this device never needs anything from the person. A way that sends
 * something new off the device is returned only with their yes; until then
 * the next way down serves, and `ask` says what could be asked.
 */
export type Way =
  | { on: "device"; engine: LocalEngine }
  | { on: "yours"; engine: ConnectionId; name: string; /** Nothing leaves: it runs on this device or the person's network. */ stays: boolean; sends?: Sends };

export type NoWay =
  /** No engine on this device can, and it never leaves the device. */
  | "device-cannot"
  /** It needs a connection, and none here can do it. */
  | "needs-ai"
  /** A connection could, but the person has not said yes to what it would send. */
  | "ask-first"
  /** This device is set to use no AI. */
  | "off-here";

export interface Resolved {
  /** The way now; undefined when there is none. */
  way: Way | undefined;
  /** Further ways, in order, for an input the first cannot take (a language the browser cannot translate). */
  then: Way[];
  /** Why there is no way. */
  none?: NoWay;
  /** A connection that could do it (or do it better) once the person says yes to what it sends. */
  ask?: { engine: ConnectionId; name: string; sends: Sends };
  /** The person's choice could not be met here, so a lesser way serves. */
  unmet?: boolean;
}

const able = (f: Facts, job: JobId): Connection[] => {
  const spec = JOBS[job];
  if (f.off.ai || !spec.skill) return [];
  const picked = f.choices.picked[job];
  const rank = (c: Connection) => (c.id === picked ? 0 : spec.first?.includes(c.id) ? 1 : 2);
  return f.connections
    .filter((c) => c.state === "ready" && c.skills.includes(spec.skill!) && (!spec.picked || c.id === picked))
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .map((x) => x.c);
};

export function resolve(job: JobId, f: Facts): Resolved {
  const spec = JOBS[job];
  const local: Way[] = spec.local.filter((e) => localReady(f, e)).map((engine) => ({ on: "device", engine }));
  if (spec.group === "device-only") return local.length ? { way: local[0], then: local.slice(1) } : { way: undefined, then: [], none: "device-cannot" };

  const sends = spec.sends!;
  const yes = (c: Connection) => c.stays || spec.asks === "click" || f.agreed.includes(agreedKey(c.id, sends));
  const toWay = (c: Connection): Way => ({ on: "yours", engine: c.id, name: c.name, stays: c.stays, ...(c.stays ? {} : { sends }) });
  const asking = (c: Connection | undefined) => (c ? { ask: { engine: c.id, name: c.name, sends } } : {});
  const can = able(f, job);
  const allowed = can.filter(yes);
  const waiting = can.find((c) => !yes(c));
  const silenced: NoWay | undefined = f.off.ai && f.connections.length ? "off-here" : undefined;

  if (spec.group === "needs-ai") {
    if (allowed.length) return { way: toWay(allowed[0]!), then: allowed.slice(1).map(toWay) };
    return { way: undefined, then: [], none: silenced ?? (waiting ? "ask-first" : "needs-ai"), ...asking(waiting) };
  }

  // device-first
  const choice = spec.choice ? f.choices[spec.choice] : "auto";
  if (choice === "yours" && allowed.length) return { way: toWay(allowed[0]!), then: [...allowed.slice(1).map(toWay), ...local] };
  const unmet = choice === "yours" ? { unmet: true } : {};
  // What is pressed for each time may reach a connection when this device cannot. What would go out
  // by itself (a stored yes) stays on this device until the person chooses the connection for it.
  const out = choice === "device" || spec.asks === "once" ? [] : allowed.map(toWay);
  const ways = [...local, ...out];
  // A connection is offered only where this device does less than it would: no engine here, or a lesser one.
  const best = spec.local[0] !== undefined && localReady(f, spec.local[0]);
  const offer = choice !== "device" && !best && spec.asks === "once" ? asking(waiting ?? allowed[0]) : {};
  if (ways.length) return { way: ways[0], then: ways.slice(1), ...offer, ...unmet };
  return { way: undefined, then: [], none: silenced ?? (spec.asks === "click" ? "needs-ai" : "device-cannot"), ...offer, ...unmet };
}
