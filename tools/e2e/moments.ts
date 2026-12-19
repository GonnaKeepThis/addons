import { moment } from "../../apps/extension/ui/copy";

/**
 * The browser checks run on a fresh profile, so pages show the default look,
 * Day (ui/look/look.ts DEFAULT_LOOK; tokens.test.ts pins it). Moment lines
 * are read from ui/copy.ts in that theme, never typed out, so changing a line
 * never breaks a check.
 */
export const E2E_THEME = "day";
export const E2E_LOOK_KEPT = moment("kept", E2E_THEME);
export const E2E_LOOK_UNKEPT = moment("unkept", E2E_THEME);
