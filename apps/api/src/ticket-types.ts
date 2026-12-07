/** As the portal's contracts (tickets.ts): a ticket's states, priorities, queues and sides. */
export const TICKET_STATUSES = ["new", "open", "waiting", "resolved", "closed"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export type TicketQueue = "organisation" | "platform";
export type TicketSide = "reporter" | "organisation" | "platform";
