---
name: console-operations
description: Run the {{product}} platform's operations in the console, such as server and lab node status, restore checks, organisations and their restrictions and erasures, settings, proxies, legal texts, mail relay, maintenance windows, relay nodes and data protection cases. Use when the person works in operations.
---

# Operations

Follow `console-basics` first. This skill needs the operations role (or admin).

## Watching

- `platform_attention`: what needs a person now. `server_status`, `server_history`, `restore_checks`
  (`set_restore_check` records one), `platform_jobs`, `platform_ai_outages` (an AI chain of the platform
  that failed altogether).
- Lab nodes: `lab_nodes`, `lab_node_history`, `set_lab_node_status`; joins with `lab_node_joins`.
- Live: `relay_nodes`, `relay_node_sessions`, `set_relay_node_enabled`, `rtc_targets`,
  `set_rtc_target_state`.

## Organisations

- `platform_organisations`, `organisation_people`, `organisation_contracts`.
- Platform accounts as figures: `platform_account_figures` (counts, no names).
- `restrict_organisation` and `lift_organisation_restriction`: say why and what the organisation
  loses, ask first.
- Erasure: `organisation_erasures`, `switch_requests`, `confirm_switch_erasure`,
  `erase_organisation` (cannot be undone: name the organisation and ask).
- Limits: `organisation_default_limits`, `set_organisation_knowledge_sources`,
  `set_organisation_knowledge_limits`.

## Platform settings

`platform_settings` and `save_platform_settings`, `maintenance_windows`, `age_groups`, proxies
(`platform_proxies`, `check_proxy`, `update_proxy`), the mail relay (`mail_relay`,
`test_mail_relay`), lab policy (`lab_policy`, `save_lab_policy`), course factory workers
(`course_factory_workers`, `save_course_factory_workers`).

## Legal texts

`legal_documents`, `legal_text`, `save_legal_text`, `fetch_legal_texts`, `translate_legal_text`.
Legal texts bind people: show every change before saving.

## Data protection

`platform_find_people`, `person_rights`, `privacy_overview`, `stuck_erasures` and
`retry_stuck_erasures`, `retention_plan`, `dsa_user_numbers`.
