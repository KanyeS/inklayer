import { test } from "node:test";
import { chromeMissing, launchChrome } from "./chrome.ts";
import { launcherTests } from "./launcher-tests.ts";

// Google Chrome itself, as people install it (CHROME_BIN to pick one). Skipped where it isn't installed, except in CI.
const missing = chromeMissing();
if (missing) test("Chrome", { skip: missing }, () => undefined);
else launcherTests("Chrome", launchChrome);
