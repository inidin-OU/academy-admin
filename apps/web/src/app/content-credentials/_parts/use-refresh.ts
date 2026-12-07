import { useEffect } from "react";

/** Reads again every 15 seconds while the page is in view: what the portal makes of the settings arrives by itself. */
export function useRefresh(reload: () => Promise<unknown>) {
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, 15_000);
    return () => clearInterval(timer);
  }, [reload]);
}
