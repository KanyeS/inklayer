import { launchChromium } from "./chromium.ts";
import { isolationTests } from "./isolation-tests.ts";

isolationTests("Chromium", launchChromium);
