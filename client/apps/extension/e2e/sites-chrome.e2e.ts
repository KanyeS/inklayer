import { test } from "node:test";
import { chromeMissing, launchChrome } from "./chrome.ts";
import { siteTests } from "./sites-tests.ts";

const missing = chromeMissing();
if (missing) test("Chrome", { skip: missing }, () => undefined);
else siteTests("Chrome", launchChrome);
