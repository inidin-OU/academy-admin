---
name: console-ai
description: Look after the AI the {{product}} platform runs itself in the console, such as providers and models, routing per task, prices, the companion's AI, DeepL and organisations' daily AI budgets. Use when the person holds the ai role and asks about the platform's AI.
---

# The platform's AI

Follow `console-basics` first. This skill needs the ai role (or admin). Provider keys are entered in
the console's pages, never through you.

- State and use: `platform_ai_setup`, `platform_ai_usage`, `platform_ai_fallbacks`, `platform_ai_speech_languages`;
  when a whole chain failed (every model of a task): `platform_ai_outages`.
- Providers: `check_platform_ai_connection`, `update_platform_ai_connection`,
  `delete_platform_ai_connection` (ask first), `list_platform_ai_models`, `list_platform_ai_voices`.
- Which provider does which task: `save_platform_ai_routing`. Show the old and the new order.
- Prices: `platform_ai_prices`, `sync_platform_ai_prices`, `apply_platform_ai_list_price`,
  `save_platform_ai_price_sync`. Prices steer which model the course factory picks: say what
  changes.
- The companion: `companion_ai`, `list_companion_ai_models`, `save_companion_ai`,
  `remove_companion_ai`.
- DeepL: `platform_deepl`, `remove_platform_deepl`.
- An organisation's daily AI budget: `set_organisation_ai_budget` (ask first).
