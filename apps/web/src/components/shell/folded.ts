/** Whether the rail is folded, kept per person in this browser; a hook of its own beside the frame. */
import { useEffect, useState } from "react";

/**
 * Whether the rail is folded to its column of areas (desktop), the pages floating beside it on hover,
 * focus or a click; folded is the start, as in the portal. Unfolded, the open area's pages stand in a
 * second column. The choice is kept per person in this browser.
 */
export function useFolded(person: string | undefined): [boolean, () => void] {
  const [folded, setFolded] = useState(true);
  useEffect(() => {
    if (!person) return;
    try {
      const stored = JSON.parse(localStorage.getItem("admin.nav") ?? "null") as { s: string; c: boolean } | null;
      setFolded(stored?.s === person ? stored.c : true);
    } catch {
      setFolded(true);
    }
  }, [person]);
  const toggle = () =>
    setFolded((c) => {
      try {
        if (person) localStorage.setItem("admin.nav", JSON.stringify({ s: person, c: !c }));
      } catch {
        // A browser without storage keeps the menu's state for this page only.
      }
      return !c;
    });
  return [folded, toggle];
}
