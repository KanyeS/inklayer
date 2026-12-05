import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { followAccent } from "@/lib/accent";
import { Popup } from "./Popup";
import "./popup.css";

// Follow the system light/dark setting; the theme's dark palette applies under the .dark class.
const darkScheme = window.matchMedia("(prefers-color-scheme: dark)");
const applyScheme = () => document.documentElement.classList.toggle("dark", darkScheme.matches);
applyScheme();
darkScheme.addEventListener("change", applyScheme);
// The server's accent colour, as the background last read it.
followAccent();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
