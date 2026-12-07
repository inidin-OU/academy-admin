/*
 * Platform → Finance (the portal's /v1/operator/finance/*, its ADR 0152 and 0200/0205): the
 * platform's own payments ledger, its customers, and the platform's accounts at the payment
 * providers. The portal reads these accounts from the database on start and again every minute
 * (its services.ts), so a change made here takes effect there within a minute. The marketplace
 * itself (/v1/operator/marketplace*) is in marketplace.ts.
 *
 * The parts are in finance/: the shared context, the forms (schemas.ts), the ledger's rows
 * (payments.ts), the Stripe account's access (stripe-access.ts), and one routes file per topic.
 */
import type { FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { adyenRoutes } from "./finance/adyen-routes.js";
import { openFinance } from "./finance/context.js";
import { ledgerRoutes } from "./finance/ledger-routes.js";
import { mangopayRoutes } from "./finance/mangopay-routes.js";
import { mollieRoutes } from "./finance/mollie-routes.js";
import { stripeRoutes } from "./finance/stripe-routes.js";
import { vivaRoutes } from "./finance/viva-routes.js";

export { csvCell, euros } from "./finance/payments.js";
export { PaymentFilter, SaveStripe } from "./finance/schemas.js";
export { openStripe, platformStripeRow, platformStripeWebhook } from "./finance/stripe-access.js";

export function financeRoutes(app: FastifyInstance, db: Db, config: Config) {
  const c = openFinance(app, db, config);
  ledgerRoutes(app, c);
  stripeRoutes(app, c);
  mollieRoutes(app, c);
  mangopayRoutes(app, c);
  adyenRoutes(app, c);
  vivaRoutes(app, c);
}
