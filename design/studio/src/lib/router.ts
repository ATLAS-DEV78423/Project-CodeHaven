import { useEffect, useState } from "react";

/** Hash routing, so a built page works from the filesystem as well as a server. */
export const navigate = (path: string): void => {
  window.location.hash = path.startsWith("#") ? path : `#${path}`;
};

const currentPath = (): string => {
  const raw = window.location.hash.replace(/^#/, "");
  // The real root is the entry resolver, not sign-up: "/" decides which of the
  // three front-door states applies, and sign-up is only one of them.
  return raw === "" ? "/" : raw;
};

export const useRoute = (): string => {
  const [route, setRoute] = useState(currentPath);

  useEffect(() => {
    const onChange = (): void => {
      setRoute(currentPath());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  return route;
};
