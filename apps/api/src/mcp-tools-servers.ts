// The MCP tools of the servers we run: lab pools, relay nodes, RTC targets and the servers' log lines on demand.
import { z } from "zod";
import { SwitchNode } from "./live-relay.js";
import { TargetState } from "./live-rtc.js";
import type { ToolSpec } from "./mcp-tools.js";
import { SERVER_LOG_TOOLS } from "./mcp-tools-server-logs.js";

/**
 * The tools of the servers we run: the lab's pools (lab.ts), the live relay's nodes and the RTC targets (the
 * console's ADR 0010). In a file of their own, as mcp-tools.ts is full. Adding or changing an RTC target takes its secret:
 * only in the console's page. The servers' log lines on demand (ADR 0052) come from mcp-tools-server-logs.ts.
 */
export const SERVER_TOOLS: readonly ToolSpec[] = [
  {
    name: "lab_pools",
    title: "Lab pools",
    method: "GET",
    path: "/api/lab/pools",
    input: z.object({}),
    description:
      "The shared pool and the organisations' own pools this month: nodes, sessions now, learning hours, peak sessions, refused starts, the median wait and memory in use.",
  },
  {
    name: "relay_nodes",
    title: "Live relay nodes",
    method: "GET",
    path: "/api/live/relay-nodes",
    input: z.object({}),
    description:
      "Every relay node of the live relay (servers of ours that hold a browser's live connection to an AI provider): region, address, version, capacity, whether it is switched on, whether it reported within freshSeconds and how long ago, the sessions it says it carries, and from the portal's sessions those open now and the last 24 hours (made, minutes, failed).",
  },
  {
    name: "relay_node_sessions",
    title: "A relay node's sessions",
    method: "GET",
    path: "/api/live/relay-nodes/{id}/sessions",
    input: z.object({ id: z.uuid().describe("Relay node id") }),
    description:
      "The node's last 50 sessions: provider, mode, organisation (none: a platform learner), when made, connected and ended, how long and how they ended. Never who or what was said.",
  },
  {
    name: "set_relay_node_enabled",
    title: "Switch a relay node on or off",
    method: "PUT",
    path: "/api/live/relay-nodes/{id}/enabled",
    input: z.object({ id: z.uuid().describe("Relay node id"), ...SwitchNode.shape }),
    description:
      "Off: the portal sends the node no new session, the running ones finish; on: it takes new ones again once it reports. Say which node and ask before switching one off.",
  },
  {
    name: "rtc_targets",
    title: "RTC targets",
    method: "GET",
    path: "/api/live/rtc-targets",
    input: z.object({}),
    description:
      "The media servers (LiveKit: one server or a cluster), our TURN servers and fixed TURN entries the portal's live sessions use: addresses, state (active, draining, off), region, whether a secret is saved (never the secret), and the portal's last probe of each (reachable, milliseconds, error, rooms and participants; watched: a probe in the last five minutes). configured: false means the portal still uses its own settings.",
  },
  {
    name: "set_rtc_target_state",
    title: "Activate, drain or switch off an RTC target",
    method: "PUT",
    path: "/api/live/rtc-targets/{id}/state",
    input: z.object({ id: z.uuid().describe("RTC target id"), ...TargetState.shape }),
    description:
      "active: new live sessions may use it; draining: the sessions already on it stay, no new one comes; off: nothing uses it, sessions on it move to another target at their next connection. Say which target and ask before draining or switching one off.",
  },
  // The servers' info lines on demand (ADR 0052).
  ...SERVER_LOG_TOOLS,
];
