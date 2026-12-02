import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

// Fonts are bundled with the app (not loaded from Google), so they work offline.
import "@fontsource/anton/400.css";
import "@fontsource-variable/inter";

import { App } from "./App";
import "./styles.css";
import "./ember.css";
import { initTheme } from "./theme";

initTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
