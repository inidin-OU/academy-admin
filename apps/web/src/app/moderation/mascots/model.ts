/** An organisation's mascot set as the API lists and shows it, its blocks, and what a new block is aimed at. */

/** Which figure an organisation chose, and which one its people see. */
type Choice = "operator" | "own" | "neutral";
/** Who confirmed holding the rights to a set, and when. */
export interface Rights {
  name: string | null;
  at: string;
}
/** One organisation in the list: its choice, what its people see, its blocks and its set in short. */
export interface Listed {
  id: string;
  organisation: string;
  choice: Choice;
  feature: boolean;
  shown: Choice;
  blocked: { set: boolean; parts: number };
  set: {
    name: string;
    version: string | null;
    draft: boolean;
    files: number;
    bytes: number;
    updatedAt: string | null;
    rights: Rights | null;
  } | null;
}
/** A block of a set or a part of it: the reasons, the statement it became and, once lifted, the note. */
export interface BlockView {
  id: string;
  part: "set" | "slot" | "speech";
  key: string | null;
  name: string;
  version: string | null;
  facts: string;
  ground: "law" | "terms";
  rule: string;
  statement: number | null;
  blockedBy: string;
  blockedAt: string;
  lifted: { by: string | null; at: string; note: string | null; notifiedAt: string | null } | null;
}
/** One organisation's set in full, as the pop-up shows it: names, the live files, the blocks. */
export interface Detail {
  organisation: { id: string; name: string; choice: Choice; feature: boolean; shown: Choice };
  set: {
    name: string;
    spokenName: string;
    updatedAt: string | null;
    rights: Rights | null;
    draft: { version: string; slots: string[]; speech: string[] } | null;
  } | null;
  live: {
    version: string;
    files: number;
    bytes: number;
    slots: {
      slot: string;
      group: string;
      thumbnail: string | null;
      alt: Record<string, string>;
      block: string | null;
    }[];
    speech: { variant: string; webm: string | null; sprite: string | null; frames: number; block: string | null }[];
    about: Record<string, string>;
  } | null;
  blocks: { inForce: BlockView[]; history: BlockView[] };
  groups: string[];
}
/** What a new block is aimed at: the whole set, or one slot or speech loop by its key. */
export type Target = { part: "set" } | { part: "slot" | "speech"; key: string };
