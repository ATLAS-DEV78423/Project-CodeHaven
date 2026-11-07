import { useEffect, useState } from "react";

/**
 * History routing, not hash routing.
 *
 * The hash router was a preview convenience — a built page opened from the
 * filesystem needs no server to route. But a shipped app has real URLs: an
 * invitation link, a Supabase confirmation redirect and a reload on
 * `/settings/members` all have to reach the same page, and `#/settings/members`
 * is not a URL a server can fall back on. The preview keeps working because
 * `vite dev` and `vite preview` both answer unknown paths with index.html.
 */

const NAVIGATE = "codehaven:navigate";

const normalize = (path: string): string => {
  const clean = path.replace(/\/+$/, "");
  return clean === "" ? "/" : clean;
};

const currentPath = (): string => {
  if (typeof window === "undefined") return "/";
  // The real root is the entry resolver, not sign-up: "/" decides which of the
  // three front-door states applies, and sign-up is only one of them.
  return normalize(window.location.pathname);
};

export const navigate = (path: string, options?: { readonly replace?: boolean }): void => {
  if (typeof window === "undefined") return;
  const next = normalize(path.startsWith("#") ? path.slice(1) : path);
  if (next === currentPath()) return;
  if (options?.replace === true) window.history.replaceState(null, "", next);
  else window.history.pushState(null, "", next);
  // `pushState` fires nothing, so the route change is announced explicitly.
  window.dispatchEvent(new Event(NAVIGATE));
};

/**
 * One delegated listener, so a plain `<a href="/sign-up">` is an in-app
 * navigation. A `<Link>` component would have to be threaded through every
 * page and every vendored block that renders a link; this needs no call sites.
 */
const interceptLinks = (event: MouseEvent): void => {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest("a");
  if (!(anchor instanceof HTMLAnchorElement)) return;
  if (anchor.target !== "" && anchor.target !== "_self") return;
  if (anchor.hasAttribute("download")) return;
  // `data-native` opts a same-origin link out of client routing. The OAuth start
  // is the case that needs it: the answer is a 302 to the provider, so the browser
  // must actually leave the page rather than have the router intercept it.
  if (anchor.hasAttribute("data-native")) return;
  const href = anchor.getAttribute("href");
  // Only same-origin absolute paths: `//host` is protocol-relative, and a bare
  // `#anchor` stays the browser's business.
  if (href === null || !href.startsWith("/") || href.startsWith("//")) return;
  event.preventDefault();
  navigate(href);
};

export const useRoute = (): string => {
  const [route, setRoute] = useState(currentPath);

  useEffect(() => {
    const sync = (): void => {
      setRoute(currentPath());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("popstate", sync);
    window.addEventListener(NAVIGATE, sync);
    document.addEventListener("click", interceptLinks);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(NAVIGATE, sync);
      document.removeEventListener("click", interceptLinks);
    };
  }, []);

  return route;
};
