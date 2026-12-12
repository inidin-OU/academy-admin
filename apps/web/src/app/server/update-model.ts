/**
 * Server → Updates (ADR 0029): what /api/server/updates answers, and sending an order. The API decides everything
 * that matters (a fresh second step, the preview an upgrade installs, the database server's maintenance window).
 */
import { api } from "@/lib/api";

/** What an order asks the server's helper to do. */
export type OrderAction = "simulate" | "upgrade" | "restart" | "reboot";
/** Where an order stands: waiting to be fetched, running, or answered. */
export type OrderState = "waiting" | "fetched" | "done" | "refused" | "failed" | "expired";

/** One order to a server's update helper and its answer. */
export interface Order {
  id: string;
  action: OrderAction;
  packages: string[];
  units: string[];
  state: OrderState;
  reason: string | null;
  changes: { name: string; installed: string; new: string; origin: string }[];
  unitStates: { unit: string; state: string }[];
  output: string | null;
  createdAt: string;
  finishedAt: string | null;
}

/** One server with its offered updates, the open findings about them, its helper and its last orders. */
export interface UpdateServer {
  address: string;
  host: string;
  roles: string[];
  updates: {
    package: string;
    source: string;
    installed: string;
    candidate: string;
    origin: string;
    security: boolean;
  }[];
  rebootRequired: boolean;
  reportedAt: string;
  helperSeenAt: string | null;
  listening: boolean;
  services: string[];
  findings: { source: string; advisory: string; severity: string; summary: string | null; fixed: string[] }[];
  orders: Order[];
  /** The lab node at this address (U6): its state and open sessions, or null for another server. */
  labNode: { id: string; name: string; status: string; sessions: number } | null;
}

/** The tab's whole answer: every server, and whether the maintenance window is locked now. */
export interface Updates {
  maintenanceLocked: boolean;
  servers: UpdateServer[];
}

/** A preview older than this can't be installed any more (the API's PREVIEW_MS). */
export const PREVIEW_MS = 30 * 60_000;

/** Whether an order still waits for its answer. */
export const open = (o: Order) => o.state === "waiting" || o.state === "fetched";

/** The newest finished preview, when it is fresh enough to install. */
export function freshPreview(s: UpdateServer): Order | null {
  const p = s.orders.find((o) => o.action === "simulate");
  if (!p || p.state !== "done" || !p.finishedAt) return null;
  return Date.now() - new Date(p.finishedAt).getTime() <= PREVIEW_MS ? p : null;
}

/** The fold's id on the page: #updates/<it> opens it, as the security page's "Fix" does. */
export const foldId = (address: string) => `upd-${address}`;

/** Sending an order; the body as the API's Send takes it. */
export const sendOrder = (body: { action: OrderAction; address: string } & Record<string, unknown>) =>
  api<{ order: Order }>("/server/updates/orders", body);
