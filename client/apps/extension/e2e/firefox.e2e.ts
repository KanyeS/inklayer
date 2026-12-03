import { launchFirefox } from "./firefox.ts";
import { launcherTests } from "./launcher-tests.ts";

// Needs Firefox 138 or later on the PATH (or FIREFOX_BIN), for WebDriver BiDi's webExtension.install.
launcherTests("Firefox", launchFirefox);
