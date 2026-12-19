/**
 * The public edition's Firefox add-on ids: `installed` for signed and store
 * builds, `test` for every other build (wxt.config.ts). tools/store/verify.ts
 * checks a store build carries exactly these.
 */
export const PUBLIC_GECKO = { installed: "{799149b6-5549-4c54-af88-32c9d503afb9}", test: "dev-build@gonnakeepthis.dev" } as const;
