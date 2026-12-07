---
name: console-admin
description: Administer the {{product}} platform as a console administrator, such as the marketplace's terms, tax rates, payouts and exceptions, plus every other area of the console. Use when the person holds the admin role and asks for something only administrators decide, or for an overview across areas.
---

# Administering the platform

Follow `console-basics` first. Administrators hold every function; the other skills of this package
(operations, AI, support, content, accounting) describe each area. This skill covers what only
administrators change.

## The marketplace

- `platform_marketplace` shows its state and terms; `save_platform_marketplace` changes them,
  `withdraw_marketplace_term_change` takes back a planned change. A change of terms reaches every
  selling organisation: show the old and the new values and ask.
- Tax rates: `marketplace_tax_rates`, `save_marketplace_tax_rates`.
- Payout settings: `save_marketplace_payouts`.
- Exceptions for single organisations: `marketplace_organisations`, `save_marketplace_exception`,
  `remove_marketplace_exception`.

## Across areas

- `platform_overview` and `platform_attention` for the state of the platform; `platform_log` for who
  did what.
- Releasing a payout run and the team's own accounts stay in the console's pages.
