/**
 * The suites a store that keeps the library must pass, for stores kept
 * outside this repository. Tests only: nothing a build imports.
 */
export { type ContractPlace, type ContractStore, type LibraryChangeLike, libraryContract } from "./library-contract";
export { savedLibrarySuite } from "./saved-suite";
