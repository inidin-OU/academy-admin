/**
 * Updates on a lab node (ADR 0029, step U6 of the plan "Server-Updates aus der Konsole"): installing docker,
 * containerd or runc, restarting their services or restarting the server ends the learners' sessions running on
 * it. Such an order goes only to a node that is draining (no new sessions) and has none left; a preview and
 * everything else go as on any server. The node is the portal's lab_nodes row with the server's address.
 */
import { AuthError } from "./auth.js";
import type { Db } from "./db.js";
import { missingTableIgnored } from "./ignored.js";

/** The packages whose update restarts docker: Docker's own, Debian's, containerd and runc. */
const DOCKER_PACKAGE = /^(docker|containerd|runc)/;
/** The services whose restart ends the sessions. */
const DOCKER_UNIT = /^(docker|containerd)[.]service$/;

/** A server's lab node, as the operations team and its heartbeat left it. */
export interface UpdateLabNode {
  id: string;
  name: string;
  status: string;
  /** Its open sessions at its last heartbeat. */
  sessions: number;
}

/** The lab node at this address, or null for a server that is none (or before the portal has lab_nodes). */
export async function labNodeAt(db: Db, address: string): Promise<UpdateLabNode | null> {
  const rows = await db.core<{ id: string; name: string; status: string; sessions: number | null }[]>`
    select id, name, status, (capacity->>'sessions')::int as sessions from lab_nodes
    where address = ${address} and status <> 'removed' limit 1`.catch(
    missingTableIgnored("host-update.lab-node", "a lab node that can't be read counts as none", []),
  );
  const n = rows[0];
  return n ? { id: n.id, name: n.name, status: n.status, sessions: n.sessions ?? 0 } : null;
}

/** Whether an order would end the sessions on a lab node: docker's packages, their services, the whole server. */
export function endsSessions(order: { action: string; expect?: string[]; units?: string[] }): boolean {
  if (order.action === "reboot") return true;
  if (order.action === "restart") return (order.units ?? []).some((u) => DOCKER_UNIT.test(u));
  if (order.action === "upgrade") return (order.expect ?? []).some((p) => DOCKER_PACKAGE.test(p.split("=")[0] ?? ""));
  return false;
}

/** On a lab node, an order that ends sessions waits until the node is drained: draining, and no session left. */
export async function checkLabDrained(
  db: Db,
  address: string,
  order: { action: string; expect?: string[]; units?: string[] },
): Promise<void> {
  if (!endsSessions(order)) return;
  const node = await labNodeAt(db, address);
  if (!node) return;
  if (node.status !== "draining")
    throw new AuthError(409, "update_drain_first", "this ends the node's sessions: drain the node first");
  if (node.sessions > 0)
    throw new AuthError(409, "update_sessions_running", `the node still has ${node.sessions} sessions: wait for them`);
}
