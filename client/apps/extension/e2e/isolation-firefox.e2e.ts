import { launchFirefox } from "./firefox.ts";
import { isolationTests } from "./isolation-tests.ts";

isolationTests("Firefox", launchFirefox);
