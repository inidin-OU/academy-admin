/** The hooks every page uses: what the signed-in person may do, and a page's data with its actions. */
import { useCallback, useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import { apiErrorText } from "@/lib/i18n";
import { useMe } from "./context";

/** May the signed-in person read or (by default) change this function (the API's permissions.ts)? */
export function useMay(fn: string, mode: "read" | "write" = "write") {
  const { permissions } = useMe();
  return permissions.includes(mode === "write" ? `${fn}:write` : fn);
}

/** A page's data: loaded once, again after every action; `act` runs one and shows its error. */
export function useData<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reload = useCallback(
    () => load().then(setData, (err: unknown) => setError(apiErrorText(err instanceof ApiError ? err : null))),
    [load],
  );
  useEffect(() => {
    void reload();
  }, [reload]);
  async function act<R>(fn: () => Promise<R>): Promise<R | undefined> {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      await reload();
      return r;
    } catch (err) {
      setError(apiErrorText(err instanceof ApiError ? err : null));
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { data, setData, error, busy, act, reload };
}
