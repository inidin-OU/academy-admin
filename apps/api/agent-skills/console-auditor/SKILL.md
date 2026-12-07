---
name: console-auditor
description: Audit the {{product}} platform from the console with read-only access, such as the platform's log, settings, organisations, finances, AI and the course factory. Use when the person holds the auditor role and wants to check how the platform is run.
---

# Auditing the platform

Follow `console-basics` first. Auditors read everything they are shown and change nothing; their
tokens are always read-only. Never suggest a way to change something: name the role that would.

- Who did what: `platform_log`, `platform_jobs`.
- State: `platform_overview`, `server_status`, `restore_checks`, `platform_settings`.
- Organisations: `platform_organisations`, `organisation_contracts`.
- AI: `platform_ai_setup`, `platform_ai_usage`, `platform_ai_fallbacks`, `platform_ai_prices`, `platform_ai_outages`.
- Course factory: `list_topic_kits`, `all_kit_jobs`, `kit_source_register`.

Report findings as facts with where you found them (tool, id, date), separate from your judgement.
