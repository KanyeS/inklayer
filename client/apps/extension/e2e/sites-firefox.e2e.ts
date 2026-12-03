import { launchFirefox } from "./firefox.ts";
import { siteTests } from "./sites-tests.ts";

siteTests("Firefox", launchFirefox);
