import { launchChromium } from "./chromium.ts";
import { siteTests } from "./sites-tests.ts";

siteTests("Chromium", launchChromium);
