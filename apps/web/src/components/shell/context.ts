/** Who is signed in, as the frame hands it to every page; a part of its own so the frame's parts can read it too. */
import { createContext, useContext } from "react";
import type { Staff } from "@/lib/api";
import { setViewerZone } from "@/lib/dates";

/** The signed-in person as the API's /me answers: who they are, their areas and what their roles may do. */
export interface Me {
  staff: Staff;
  areas: string[];
  watches: boolean;
  /** Each function the roles may read ("fn") and change ("fn:write"): the API's permissions.ts. */
  permissions: string[];
  timeZone: string | null;
}

/** The viewer's zone (the member's choice, else the device's) is set before any page renders (ADR 0021, Z7). */
export const withZone = (set: (m: Me) => void) => (m: Me) => {
  setViewerZone(m.timeZone);
  set(m);
};

/** The one context the frame fills once it knows who is signed in. */
export const MeContext = createContext<Me | null>(null);

/** The signed-in person; the frame renders its pages only once it knows them. */
export const useMe = () => useContext(MeContext)!;
