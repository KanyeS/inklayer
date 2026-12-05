import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyRememberedAccent } from "./lib/appearance";
import { queryClient } from "./lib/query";
import "./styles.css";

// Follow the system light/dark setting; the theme's dark palette applies under the .dark class.
const darkScheme = window.matchMedia("(prefers-color-scheme: dark)");
const applyScheme = () => document.documentElement.classList.toggle("dark", darkScheme.matches);
applyScheme();
darkScheme.addEventListener("change", applyScheme);
// The instance's accent colour from the last visit, before the first paint (the app checks for a newer one).
applyRememberedAccent();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
