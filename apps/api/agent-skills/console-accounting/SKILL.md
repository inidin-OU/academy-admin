---
name: console-accounting
description: Keep the {{product}} platform's finances in the console, such as payments, customers, plans and prices, vouchers, Pro, add-ons, payment providers, the marketplace's claims and payout runs, commission invoices and the accounting archive. Use when the person works in accounting.
---

# The platform's finances

Follow `console-basics` first. This skill needs the accounting role (or admin). Money moves here:
before any tool that charges, pays, refunds, gives away or changes a price, say the amount, who is
affected and whether it can be undone, and wait for a clear "yes". Releasing a payout run happens in
the console's pages.

## Overview and records

`platform_finance_overview`, `platform_payments` (`platform_payments_csv`), `platform_customers`,
`platform_customer`, `accounting_archive_summary`, `accounting_archive`.

## Plans, prices and Pro

`platform_plan_prices`, `save_platform_plan_prices`, `platform_organisation_plans`,
`set_platform_organisation_plan`, `premium_settings`, `save_premium_settings`,
`premium_terminations`, `mark_premium_termination_handled`. Paying accounts: `list_platform_learners`.

## Vouchers, add-ons and goodwill

`platform_vouchers`, `create_platform_voucher`, `revoke_platform_voucher`;
`organisation_addon_requests`, `organisation_addons`, `give_organisation_factory_runs`;
`learner_course_points`, `give_learner_course_points`.

## Payment providers

Status with `platform_stripe_status`, `platform_mollie_status`, `platform_mangopay_status`,
`platform_adyen_status`, `platform_viva_status`; disconnecting one stops payments: ask first.

## Marketplace

`platform_marketplace_balances`, `marketplace_claims`, `settle_marketplace_claim`, `payout_runs`,
`prepare_payout_run`, `cancel_payout_run`, `mark_payout`, `payout_run_csv`,
`organisation_commission_invoice`, `issue_organisation_commission_invoice`,
`platform_seller_report`.
