---
name: console-content
description: Build and keep the {{product}} platform's content in the console, such as topic kits and the course factory, blocks and their versions, sources, lab environments and reference playthroughs, the standard material list, knowledge providers, web search and Creative Space. Use when the person works on the platform's content.
---

# The platform's content

Follow `console-basics` first. This skill needs the content role (or admin). Course factory jobs and
web search cost money: name the budget and ask before starting them.

## Topic kits and the course factory

- `list_topic_kits`, `topic_kit`, `create_topic_kit`, `update_topic_kit`, `archive_topic_kit`.
- Blocks: `save_kit_block`, `kit_block`, `create_kit_version`, `kit_version`,
  `approve_kit_version`, `block_kit_version`; modules and projects with `save_kit_module`,
  `save_kit_project`, `approve_kit_project`.
- Plan and research: `start_kit_plan`, `approve_kit_step`, `return_kit_step`, `kit_research`,
  `kit_sources`, `approve_kit_source`, `scout_kit_sources`.
- Jobs: `start_kit_job`, `kit_jobs`, `kit_job`, `retry_kit_job`, `cancel_kit_job`,
  `set_kit_budget`, `pause_kit`.
- Courses: `compose_kit_course`, `kit_composition`, `kit_overview`, `course_from_kit`; languages
  with `translate_kit` and `kit_translations`.

## Labs

`list_lab_environments`, `create_lab_environment`, `add_lab_environment_version`,
`rebuild_lab_environment`; reference playthroughs with `start_lab_playthrough`,
`lab_playthroughs`, `lab_playthrough`.

## Material, knowledge and search

- Standard materials: `platform_standard_materials`, `add_standard_material`,
  `update_standard_material`, `standard_material_from_link`.
- Knowledge: `knowledge_base_overview`, `knowledge_providers`, `test_knowledge_provider`,
  `trusted_sites`, `glossary_terms`.
- Web search: `check_web_search_account`, `try_web_search`.

## Creative Space

`creative_space`, `switch_creative_space`, `add_creative_trainer`, `remove_creative_trainer`.
