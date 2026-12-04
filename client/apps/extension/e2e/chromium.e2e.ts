import { launchChromium } from "./chromium.ts";
import { launcherTests } from "./launcher-tests.ts";

// Needs the Chromium that playwright-core installs: `pnpm --filter @pinmeld/extension exec playwright-core install chromium`.
launcherTests("Chromium", launchChromium);
