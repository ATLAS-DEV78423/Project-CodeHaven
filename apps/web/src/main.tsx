import { App } from "@studio/App.tsx";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./app.css";

/**
 * The production entry. There is nothing to bootstrap: the session is a pair of
 * httpOnly cookies, so there is no token to load into memory and no store to
 * hydrate. The CSRF cookie is fetched on demand by the first request that needs
 * it, which keeps a page view from costing a refresh round trip.
 */
const container = document.getElementById("root");
if (container === null) {
  throw new Error("the page has no #root element");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
