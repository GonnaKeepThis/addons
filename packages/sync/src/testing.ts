/**
 * The sync tests as suites that take their stores as a parameter, so a store
 * kept outside this repository can be held to the same invariants. Tests
 * only: nothing a build imports.
 */
export { type ConvergenceDevice, convergenceSuite } from "./convergence-suite";
export { type SyncTestBackend, syncSuite } from "./sync-suite";
