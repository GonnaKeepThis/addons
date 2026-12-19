/**
 * Which features the build under test parks (apps/extension/lib/parked.ts).
 * A check reads the same GONNAKEEPTHIS_UNPARK the build was made with:
 * `pnpm e2e:parked` builds and runs with it set to "all".
 */
import { parkedIn, type ParkedFeature } from "../../apps/extension/lib/parked";

const parked = parkedIn(process.env.GONNAKEEPTHIS_UNPARK ?? "");
export const isParked = (f: ParkedFeature): boolean => parked.has(f);
export type { ParkedFeature };
