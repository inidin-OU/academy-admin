/** The image builder's data, as GET /api/lab/images gives it (the API's lab-images.ts). */
export type NodeState = "waiting" | "building" | "active" | "failed" | "removing";
/** A held version's build on a node (ADR 0014, 0020). */
export type HeldState = "waiting" | "building" | "built" | "failed";
/** An older version a node keeps for running courses, with its build. */
export interface HeldVersion {
  number: number;
  state: HeldState;
  startedAt: string;
  finishedAt: string | null;
  builtAt: string | null;
  sizeMb: number | null;
  log: string | null;
}
export interface ImageNode {
  nodeId: string;
  nodeName: string | null;
  wanted: number | null;
  active: number | null;
  state: NodeState;
  outdated: boolean;
  builtAt: string | null;
  sizeMb: number | null;
  lastBuild: {
    number: number | null;
    startedAt: string;
    finishedAt: string | null;
    ok: boolean | null;
    log: string | null;
  } | null;
  /** Older versions it keeps for running courses, newest first. */
  held?: HeldVersion[];
}
export interface Version {
  number: number;
  recipeHash: string;
  sizeBytes: number;
  fromTemplateHash: string | null;
  createdAt: string;
}
export interface Image {
  id: string;
  key: string;
  title: string;
  templateKey: string | null;
  archivedAt: string | null;
  templateNewer: boolean;
  versions: Version[];
  nodes: ImageNode[];
}
export interface LabNode {
  id: string;
  name: string;
  tenantId: string | null;
  status: string;
  buildProxy: string | null;
}
export interface Images {
  templates: { key: string; recipeHash: string; sizeBytes: number; seenAt: string }[];
  nodes: LabNode[];
  images: Image[];
}
export type RecipeFile = { path: string; text: string } | { path: string; base64: string };
