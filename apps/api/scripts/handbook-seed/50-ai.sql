
insert into platform.ai_scope_settings (tenant_id, enabled, updated_by, updated_at)
select null, true, null, now() - interval '12 days'
where not exists (select 1 from platform.ai_scope_settings where tenant_id is null);

insert into platform.ai_connections (id, tenant_id, name, vendor, api_key, key_hint, endpoint, account_name, monthly_budget_eur, checked_at, check_error, created_at, updated_at)
values
  ('d0000000-0000-4000-8000-005000000001', null, 'Anthropic', 'anthropic', null, 'sk-ant…h7Qa', null, null, 400.00, now() - interval '2 hours', null, now() - interval '40 days', now() - interval '6 days'),
  ('d0000000-0000-4000-8000-005000000002', null, 'OpenAI', 'openai', null, 'sk-pro…x2Lm', null, null, 250.00, now() - interval '2 hours', null, now() - interval '39 days', now() - interval '6 days'),
  ('d0000000-0000-4000-8000-005000000003', null, 'Mistral EU', 'mistral', null, 'kQ3vZ8…p0Rt', null, null, null, now() - interval '2 hours', null, now() - interval '38 days', now() - interval '9 days'),
  ('d0000000-0000-4000-8000-005000000004', null, 'Azure Speech EU', 'azure', null, '4f1c9a…b7e2', 'https://westeurope.api.cognitive.microsoft.com', null, 60.00, now() - interval '2 hours', null, now() - interval '30 days', now() - interval '30 days'),
  ('d0000000-0000-4000-8000-005000000005', null, 'Gemini (trial)', 'gemini', null, 'AIzaSy…9kWq', null, null, 20.00, now() - interval '3 hours', '403: API key not valid. Please pass a valid API key.', now() - interval '5 days', now() - interval '5 days')
on conflict do nothing;

insert into platform.ai_models (id, connection_id, tenant_id, kind, role, model, input_price, output_price, cache_read_price, cache_write_price, voice, effort, created_at)
values
  ('d0000000-0000-4000-8000-005000000101', 'd0000000-0000-4000-8000-005000000001', null, 'chat', 'reasoning', 'claude-opus-4-5', 4.3100, 21.5500, 0.4310, 5.3900, null, 'high', now() - interval '40 days'),
  ('d0000000-0000-4000-8000-005000000102', 'd0000000-0000-4000-8000-005000000001', null, 'chat', 'standard', 'claude-sonnet-4-5', 2.5900, 12.9300, 0.2590, 3.2300, null, null, now() - interval '40 days'),
  ('d0000000-0000-4000-8000-005000000103', 'd0000000-0000-4000-8000-005000000001', null, 'chat', 'fast', 'claude-haiku-4-5', 0.8000, 4.0000, null, null, null, 'low', now() - interval '40 days'),
  ('d0000000-0000-4000-8000-005000000111', 'd0000000-0000-4000-8000-005000000002', null, 'chat', 'standard', 'gpt-5.1', 1.0000, 8.0000, 0.1000, null, null, null, now() - interval '39 days'),
  ('d0000000-0000-4000-8000-005000000112', 'd0000000-0000-4000-8000-005000000002', null, 'chat', 'fast', 'gpt-5-mini', 0.0220, 1.7200, null, null, null, null, now() - interval '39 days'),
  ('d0000000-0000-4000-8000-005000000113', 'd0000000-0000-4000-8000-005000000002', null, 'embeddings', 'embeddings', 'text-embedding-3-large', 0.1100, null, null, null, null, null, now() - interval '39 days'),
  ('d0000000-0000-4000-8000-005000000114', 'd0000000-0000-4000-8000-005000000002', null, 'transcription', 'transcription', 'gpt-4o-transcribe', 0.0052, null, null, null, null, null, now() - interval '39 days'),
  ('d0000000-0000-4000-8000-005000000115', 'd0000000-0000-4000-8000-005000000002', null, 'speech', 'speech', 'gpt-4o-mini-tts', 10.3000, null, null, null, 'coral', null, now() - interval '39 days'),
  ('d0000000-0000-4000-8000-005000000116', 'd0000000-0000-4000-8000-005000000002', null, 'voice', 'voice', 'gpt-realtime', 0.0520, null, null, null, null, null, now() - interval '20 days'),
  ('d0000000-0000-4000-8000-005000000121', 'd0000000-0000-4000-8000-005000000003', null, 'chat', 'standard', 'mistral-large-latest', 1.7200, 5.1700, null, null, null, null, now() - interval '38 days'),
  ('d0000000-0000-4000-8000-005000000122', 'd0000000-0000-4000-8000-005000000003', null, 'chat', 'fast', 'mistral-small-latest', 0.0860, 0.2600, null, null, null, null, now() - interval '38 days'),
  ('d0000000-0000-4000-8000-005000000123', 'd0000000-0000-4000-8000-005000000003', null, 'embeddings', 'embeddings', 'mistral-embed', 0.0860, null, null, null, null, null, now() - interval '38 days'),
  ('d0000000-0000-4000-8000-005000000124', 'd0000000-0000-4000-8000-005000000003', null, 'transcription', 'transcription', 'voxtral-mini-transcribe-realtime-3', 0.0026, null, null, null, null, null, now() - interval '38 days'),
  ('d0000000-0000-4000-8000-005000000125', 'd0000000-0000-4000-8000-005000000003', null, 'speech', 'speech', 'voxtral-mini-tts-3-0', 13.0000, null, null, null, 'heidi', null, now() - interval '38 days'),
  ('d0000000-0000-4000-8000-005000000131', 'd0000000-0000-4000-8000-005000000004', null, 'transcription', 'transcription', 'azure-stt', 0.0086, null, null, null, null, null, now() - interval '30 days'),
  ('d0000000-0000-4000-8000-005000000132', 'd0000000-0000-4000-8000-005000000004', null, 'speech', 'speech', 'azure-neural-tts', 13.8000, null, null, null, 'et-EE-AnuNeural', null, now() - interval '30 days'),
  ('d0000000-0000-4000-8000-005000000133', 'd0000000-0000-4000-8000-005000000004', null, 'pronunciation', 'pronunciation', 'pronunciation-assessment', 0.0110, null, null, null, null, null, now() - interval '30 days'),
  ('d0000000-0000-4000-8000-005000000141', 'd0000000-0000-4000-8000-005000000005', null, 'chat', 'standard', 'gemini-2.5-pro', null, null, null, null, null, null, now() - interval '5 days')
on conflict do nothing;
insert into platform.ai_task_routes (id, tenant_id, purpose, position, connection_id)
values
  ('d0000000-0000-4000-8000-005000000201', null, 'chat.default', 0, 'd0000000-0000-4000-8000-005000000001'),
  ('d0000000-0000-4000-8000-005000000202', null, 'chat.default', 1, 'd0000000-0000-4000-8000-005000000002'),
  ('d0000000-0000-4000-8000-005000000203', null, 'chat.companion', 0, 'd0000000-0000-4000-8000-005000000003'),
  ('d0000000-0000-4000-8000-005000000204', null, 'chat.companion', 1, 'd0000000-0000-4000-8000-005000000002'),
  ('d0000000-0000-4000-8000-005000000205', null, 'chat.memory', 0, 'd0000000-0000-4000-8000-005000000003'),
  ('d0000000-0000-4000-8000-005000000206', null, 'chat.safety', 0, 'd0000000-0000-4000-8000-005000000003'),
  ('d0000000-0000-4000-8000-005000000207', null, 'chat.studio.plan', 0, 'd0000000-0000-4000-8000-005000000001'),
  ('d0000000-0000-4000-8000-005000000208', null, 'chat.studio.check', 0, 'd0000000-0000-4000-8000-005000000002'),
  ('d0000000-0000-4000-8000-005000000209', null, 'chat.studio.second_check', 0, 'd0000000-0000-4000-8000-005000000003'),
  ('d0000000-0000-4000-8000-005000000210', null, 'chat.studio.third_check', 0, 'd0000000-0000-4000-8000-005000000002'),
  ('d0000000-0000-4000-8000-005000000211', null, 'chat.studio.third_check', 1, 'd0000000-0000-4000-8000-005000000003'),
  ('d0000000-0000-4000-8000-005000000212', null, 'chat.studio.third_check', 2, 'd0000000-0000-4000-8000-005000000001'),
  ('d0000000-0000-4000-8000-005000000213', null, 'chat.studio.blocks', 0, 'd0000000-0000-4000-8000-005000000001'),
  ('d0000000-0000-4000-8000-005000000214', null, 'chat.studio.blocks', 1, 'd0000000-0000-4000-8000-005000000002'),
  ('d0000000-0000-4000-8000-005000000215', null, 'chat.studio.block_check', 0, 'd0000000-0000-4000-8000-005000000002'),
  ('d0000000-0000-4000-8000-005000000216', null, 'chat.studio.block_check', 1, 'd0000000-0000-4000-8000-005000000003'),
  ('d0000000-0000-4000-8000-005000000217', null, 'embeddings', 0, 'd0000000-0000-4000-8000-005000000002'),
  ('d0000000-0000-4000-8000-005000000218', null, 'transcription.media', 0, 'd0000000-0000-4000-8000-005000000002'),
  ('d0000000-0000-4000-8000-005000000219', null, 'transcription.media', 1, 'd0000000-0000-4000-8000-005000000004'),
  ('d0000000-0000-4000-8000-005000000220', null, 'transcription.realtime', 0, 'd0000000-0000-4000-8000-005000000003'),
  ('d0000000-0000-4000-8000-005000000221', null, 'speech.narration', 0, 'd0000000-0000-4000-8000-005000000002'),
  ('d0000000-0000-4000-8000-005000000222', null, 'speech.companion', 0, 'd0000000-0000-4000-8000-005000000003'),
  ('d0000000-0000-4000-8000-005000000223', null, 'speech.companion', 1, 'd0000000-0000-4000-8000-005000000004'),
  ('d0000000-0000-4000-8000-005000000224', null, 'pronunciation.assess', 0, 'd0000000-0000-4000-8000-005000000004'),
  ('d0000000-0000-4000-8000-005000000225', null, 'voice.agent', 0, 'd0000000-0000-4000-8000-005000000002')
on conflict do nothing;

insert into platform.ai_task_efforts (id, tenant_id, purpose, effort, updated_by, updated_at)
values
  ('d0000000-0000-4000-8000-005000000301', null, 'chat.studio.plan', 'high', null, now() - interval '6 days'),
  ('d0000000-0000-4000-8000-005000000302', null, 'chat.companion', 'low', null, now() - interval '6 days')
on conflict do nothing;
insert into public.ai_usage (id, tenant_id, user_id, feature, provider, model, input_tokens, output_tokens, cache_read_tokens, latency_ms, created_at, purpose, connection_id, model_id, cost_eur, audio_seconds, characters, served_by_platform, effort)
overriding system value
select 5000000000 + u.n * 100 + g, null, null, u.feature, u.provider, u.model, u.tin, u.tout, u.tcache, 1800,
  now() - (g * interval '1 hour') * u.spread - interval '20 minutes', u.purpose, u.conn, u.mid, u.cost, u.secs, u.chars, true, u.effort
from (values
  (1, 'companion', 'mistral', 'mistral-large-latest', 1900, 420, 0, 'chat.companion', 'd0000000-0000-4000-8000-005000000003'::uuid, 'd0000000-0000-4000-8000-005000000121'::uuid, 0.0054, null::numeric, null::int, 80, 8, null::text),
  (2, 'course_studio', 'anthropic', 'claude-sonnet-4-5', 14000, 3200, 9000, 'chat.studio.blocks', 'd0000000-0000-4000-8000-005000000001'::uuid, 'd0000000-0000-4000-8000-005000000102'::uuid, 1.6200, null, null, 60, 11, null),
  (3, 'course_studio', 'anthropic', 'claude-opus-4-5', 9000, 2600, 4000, 'chat.studio.plan', 'd0000000-0000-4000-8000-005000000001'::uuid, 'd0000000-0000-4000-8000-005000000101'::uuid, 2.4000, null, null, 12, 50, 'high'),
  (4, 'course_studio', 'openai', 'gpt-5.1', 12000, 900, 6000, 'chat.studio.block_check', 'd0000000-0000-4000-8000-005000000002'::uuid, 'd0000000-0000-4000-8000-005000000111'::uuid, 0.4200, null, null, 60, 11, 'medium'),
  (5, 'knowledge', 'openai', 'text-embedding-3-large', 6000, 0, 0, 'embeddings', 'd0000000-0000-4000-8000-005000000002'::uuid, 'd0000000-0000-4000-8000-005000000113'::uuid, 0.0007, null, null, 90, 7, null),
  (6, 'speech', 'mistral', 'voxtral-mini-tts-3-0', 0, 0, 0, 'speech.companion', 'd0000000-0000-4000-8000-005000000003'::uuid, 'd0000000-0000-4000-8000-005000000125'::uuid, 0.0091, null, 700, 70, 9, null),
  (7, 'live', 'openai', 'gpt-realtime', 0, 0, 0, 'voice.agent', 'd0000000-0000-4000-8000-005000000002'::uuid, 'd0000000-0000-4000-8000-005000000116'::uuid, 0.2600, 300, null, 25, 26, null),
  (8, 'pronunciation', 'azure', 'pronunciation-assessment', 0, 0, 0, 'pronunciation.assess', 'd0000000-0000-4000-8000-005000000004'::uuid, 'd0000000-0000-4000-8000-005000000133'::uuid, 0.0011, 6, null, 40, 16, null),
  (9, 'transcription', 'openai', 'gpt-4o-transcribe', 0, 0, 0, 'transcription.media', 'd0000000-0000-4000-8000-005000000002'::uuid, 'd0000000-0000-4000-8000-005000000114'::uuid, 0.0624, 720, null, 20, 30, null)
) as u(n, feature, provider, model, tin, tout, tcache, purpose, conn, mid, cost, secs, chars, calls, spread, effort),
lateral generate_series(1, u.calls) as g
on conflict do nothing;

update admin.ai_price_sync
set started_at = now() - interval '5 hours 2 minutes', finished_at = now() - interval '5 hours', error = null,
  usd_per_eur = 1.1612, rate_date = (now() - interval '1 day')::date,
  counts = '{"models": 9, "found": 8, "applied": 1, "matches": 2, "pending": 1, "manual": 1, "below_list": 1, "single": 1, "not_found": 1, "catalog": 14}'::jsonb
where id and finished_at is null;

insert into admin.ai_model_prices (model_id, connection_id, vendor, model, sources, confident, status, applied, applied_at, checked_at)
values
  ('d0000000-0000-4000-8000-005000000101', 'd0000000-0000-4000-8000-005000000001', 'anthropic', 'claude-opus-4-5',
    '{"openrouter": {"input": 4.31, "output": 21.55, "cacheRead": 0.431, "cacheWrite": 5.39, "id": "anthropic/claude-opus-4.5"}, "litellm": {"input": 4.31, "output": 21.55, "cacheRead": 0.431, "cacheWrite": 5.39, "id": "claude-opus-4-5"}}',
    '{"input": 4.31, "output": 21.55, "cacheRead": 0.431, "cacheWrite": 5.39}', 'matches', null, null, now() - interval '5 hours'),
  ('d0000000-0000-4000-8000-005000000102', 'd0000000-0000-4000-8000-005000000001', 'anthropic', 'claude-sonnet-4-5',
    '{"openrouter": {"input": 2.59, "output": 12.93, "cacheRead": 0.259, "cacheWrite": 3.23, "id": "anthropic/claude-sonnet-4.5"}, "litellm": {"input": 2.59, "output": 12.93, "cacheRead": 0.259, "cacheWrite": 3.23, "id": "claude-sonnet-4-5"}}',
    '{"input": 2.59, "output": 12.93, "cacheRead": 0.259, "cacheWrite": 3.23}', 'applied',
    '{"input": 2.59, "output": 12.93, "cacheRead": 0.259, "cacheWrite": 3.23}', now() - interval '6 days', now() - interval '5 hours'),
  ('d0000000-0000-4000-8000-005000000103', 'd0000000-0000-4000-8000-005000000001', 'anthropic', 'claude-haiku-4-5',
    '{"openrouter": {"input": 0.86, "output": 4.31, "cacheRead": 0.086, "cacheWrite": 1.08, "id": "anthropic/claude-haiku-4.5"}, "litellm": {"input": 0.86, "output": 4.31, "cacheRead": 0.086, "cacheWrite": 1.08, "id": "claude-haiku-4-5"}}',
    '{"input": 0.86, "output": 4.31, "cacheRead": 0.086, "cacheWrite": 1.08}', 'pending', null, null, now() - interval '5 hours'),
  ('d0000000-0000-4000-8000-005000000111', 'd0000000-0000-4000-8000-005000000002', 'openai', 'gpt-5.1',
    '{"openrouter": {"input": 1.08, "output": 8.61, "cacheRead": 0.108, "cacheWrite": null, "id": "openai/gpt-5.1"}, "litellm": {"input": 1.08, "output": 8.61, "cacheRead": 0.108, "cacheWrite": null, "id": "gpt-5.1"}}',
    '{"input": 1.08, "output": 8.61, "cacheRead": 0.108, "cacheWrite": null}', 'manual', null, null, now() - interval '5 hours'),
  ('d0000000-0000-4000-8000-005000000112', 'd0000000-0000-4000-8000-005000000002', 'openai', 'gpt-5-mini',
    '{"openrouter": {"input": 0.22, "output": 1.72, "cacheRead": 0.022, "cacheWrite": null, "id": "openai/gpt-5-mini"}, "litellm": {"input": 0.22, "output": 1.72, "cacheRead": 0.022, "cacheWrite": null, "id": "gpt-5-mini"}}',
    '{"input": 0.22, "output": 1.72, "cacheRead": 0.022, "cacheWrite": null}', 'below_list', null, null, now() - interval '5 hours'),
  ('d0000000-0000-4000-8000-005000000121', 'd0000000-0000-4000-8000-005000000003', 'mistral', 'mistral-large-latest',
    '{"openrouter": null, "litellm": {"input": 1.72, "output": 5.17, "cacheRead": null, "cacheWrite": null, "id": "mistral/mistral-large-latest"}}',
    null, 'single', null, null, now() - interval '5 hours'),
  ('d0000000-0000-4000-8000-005000000122', 'd0000000-0000-4000-8000-005000000003', 'mistral', 'mistral-small-latest',
    '{"openrouter": {"input": 0.086, "output": 0.26, "cacheRead": null, "cacheWrite": null, "id": "mistralai/mistral-small"}, "litellm": {"input": 0.086, "output": 0.26, "cacheRead": null, "cacheWrite": null, "id": "mistral/mistral-small-latest"}}',
    '{"input": 0.086, "output": 0.26, "cacheRead": null, "cacheWrite": null}', 'matches', null, null, now() - interval '5 hours'),
  ('d0000000-0000-4000-8000-005000000141', 'd0000000-0000-4000-8000-005000000005', 'gemini', 'gemini-2.5-pro',
    '{"openrouter": null, "litellm": null}', null, 'not_found', null, null, now() - interval '5 hours')
on conflict do nothing;
insert into admin.ai_model_catalog (vendor, mode, model, price, endpoints, reasoning, deprecation, successor, checked_at)
values
  ('openai', 'chat', 'gpt-5-mini', '{"in": 0.22, "out": 1.72, "cacheRead": 0.022}', '{}', true, null, null, now() - interval '5 hours'),
  ('openai', 'chat', 'gpt-5.1', '{"in": 1.08, "out": 8.61, "cacheRead": 0.108}', '{}', true, null, null, now() - interval '5 hours'),
  ('openai', 'chat', 'gpt-4.1-mini', '{"in": 0.34, "out": 1.38, "cacheRead": 0.086}', '{}', false, (now() + interval '75 days')::date, 'gpt-5-mini', now() - interval '5 hours'),
  ('openai', 'audio_transcription', 'gpt-4o-mini-transcribe', '{"minute": 0.0026}', '{/v1/audio/transcriptions}', false, null, null, now() - interval '5 hours'),
  ('openai', 'audio_transcription', 'gpt-live-transcribe', '{"minute": 0.0052}', '{/v1/realtime/transcription_sessions}', false, null, null, now() - interval '5 hours'),
  ('openai', 'audio_speech', 'gpt-4o-mini-tts', '{"millionChars": 10.3}', '{}', false, null, null, now() - interval '5 hours'),
  ('mistral', 'chat', 'mistral-medium-latest', '{"in": 0.34, "out": 1.72}', '{}', false, null, null, now() - interval '5 hours'),
  ('mistral', 'chat', 'mistral-small-latest', '{"in": 0.086, "out": 0.26}', '{}', false, null, null, now() - interval '5 hours'),
  ('mistral', 'audio_transcription', 'voxtral-mini-transcribe-3', '{"minute": 0.0009}', '{}', false, null, null, now() - interval '5 hours'),
  ('mistral', 'audio_transcription', 'voxtral-mini-transcribe-realtime-3', '{"minute": 0.0026}', '{}', false, null, null, now() - interval '5 hours'),
  ('mistral', 'audio_speech', 'voxtral-mini-tts-3', '{"millionChars": 13}', '{}', false, null, null, now() - interval '5 hours'),
  ('anthropic', 'chat', 'claude-haiku-4-5', '{"in": 0.86, "out": 4.31, "cacheRead": 0.086}', '{}', true, null, null, now() - interval '5 hours'),
  ('anthropic', 'chat', 'claude-sonnet-4-5', '{"in": 2.59, "out": 12.93, "cacheRead": 0.259}', '{}', true, null, null, now() - interval '5 hours')
on conflict do nothing;

insert into platform.live_provider_approvals (id, tenant_id, provider, mode, legal_basis, dpa_reference, transfer_basis, transfer_details, data_flows, review_on, recorded_by, recorded_at, updated_by, updated_at)
values
  ('d0000000-0000-4000-8000-005000000401', null, 'openai', 'live_conversation',
    'Art. 6(1)(b) GDPR: the learner starts the live conversation as part of the learning service they signed up for.',
    'OpenAI Data Processing Addendum, signed 14 Oct 2026, filed in the contracts folder "Providers / OpenAI".',
    'adequacy',
    'OpenAI, L.L.C. as listed in the Data Privacy Framework list, covering the API platform (Realtime API).',
    'Audio of the learner, its transcript and the learner''s IP address go to OpenAI. API data is kept up to 30 days for abuse monitoring, then deleted; it is not used for training.',
    (now() + interval '90 days')::date,
    (select id from admin.staff order by created_at limit 1), now() - interval '20 days',
    (select id from admin.staff order by created_at limit 1), now() - interval '20 days')
on conflict do nothing;

insert into site.assistant_seal_key (id, public_key, fingerprint, updated_at)
values (1, 'qAkHnfBRNkLoYF41RNh_ozr2xZJmQ96f9OBV02pEvQQ', '0d4b139b5d28b579', now() - interval '25 days')
on conflict do nothing;

insert into site.assistant_connections (name, vendor, url, key_sealed, key_hint, updated_at)
values
  ('mistral', 'mistral', null, 'v1.mDlOwgUnEx5hTwNbXJk7tz5I-OSx1dkGxfVH0M5rMnA.nEbKxmCssbu0jcHc.pqPZwBx9CoeVM-c_JmXuiQ.Y9VtllPymqHruJqjRWe_kw0jUxmIyXrITGLlwkQ8HlbNPYun', 'mk-han…stral', now() - interval '24 days'),
  ('openai', 'openai', null, 'v1.G8lpyIJXDxTL9ev6snWSUqIaHjvYFbyVPrKv64zTmGs.oTHxtwWnwoY7deQY.7PNCyC7j17f-4-_fUecLww.RyWt2pdVHncF7hgbEzKCKTJB7_uFOxLhVwTNWgNlFK7TlKs', 'sk-han…penai', now() - interval '24 days'),
  ('anthropic', 'anthropic', null, 'v1.nloHfKH0WVvUY4BCs0Nrr_82DbnkI5vPp8ECSMlXYhw.VpWvYG038Kf-tXPe.tI0oz6-q12DVy3XCBFxfvw.21k3m0sN4iXjJJQ0v-8oIazHhJMZDhN4fUFOoi6vO88', 'sk-ant…0050', now() - interval '24 days'),
  ('own-llm', 'openai-compatible', 'https://llm.example.eu/v1', null, null, now() - interval '10 days')
on conflict do nothing;

insert into site.assistant_settings (id, enabled, voice, daily_budget_cents, tasks, updated_at, updated_by)
values (1, true, true, 800, '{
  "chat": [
    {"connection": "mistral", "model": "mistral-medium-latest", "price": {"in": 0.34, "out": 1.72}},
    {"connection": "openai", "model": "gpt-5-mini", "price": {"in": 0.22, "out": 1.72, "cacheRead": 0.022}, "reasoning": "low"},
    {"connection": "anthropic", "model": "claude-haiku-4-5", "price": {"in": 0.86, "out": 4.31, "cacheRead": 0.086}, "fallbacks": "default"}
  ],
  "transcription": [
    {"connection": "mistral", "model": "voxtral-mini-transcribe-3", "price": {"minute": 0.0009}},
    {"connection": "openai", "model": "gpt-4o-mini-transcribe", "price": {"minute": 0.0026}}
  ],
  "speech": [
    {"connection": "mistral", "model": "voxtral-mini-tts-3", "voice": "paul", "voices": {"de": "heidi", "fr": "marie"}, "price": {"millionChars": 13}},
    {"connection": "openai", "model": "gpt-4o-mini-tts", "voice": "coral", "price": {"millionChars": 10.3}}
  ],
  "realtime": [
    {"connection": "mistral", "model": "voxtral-mini-transcribe-realtime-3", "price": {"minute": 0.0026}}
  ]
}'::jsonb, now() - interval '3 days', 'Robin Vale')
on conflict do nothing;
insert into site.assistant_costs (day, connection, model, answers, input_tokens, output_tokens, cache_read_tokens, cost_cents, audio_seconds, characters)
select (now() at time zone 'utc')::date - d, 'mistral', 'mistral-medium-latest',
  40 + (d * 7) % 23, (40 + (d * 7) % 23) * 5200, (40 + (d * 7) % 23) * 380, 0,
  case when d = 0 then 610 when d = 9 then 790 else 260 + ((d * 37) % 190) end, 0, 0
from generate_series(0, 29) d
union all
select (now() at time zone 'utc')::date - d, 'openai', 'gpt-5-mini', 3 + d % 4, (3 + d % 4) * 5400, (3 + d % 4) * 420, 2000,
  case when d = 9 then 30 else 12 + d % 9 end, 0, 0
from generate_series(0, 29) d
union all
select (now() at time zone 'utc')::date - d, 'mistral', 'voxtral-mini-transcribe-3', 0, 0, 0, 0, 2 + d % 3, 600 + (d * 53) % 900, 0
from generate_series(0, 29) d
union all
select (now() at time zone 'utc')::date - d, 'mistral', 'voxtral-mini-tts-3', 0, 0, 0, 0, 40 + (d * 13) % 50, 0, 32000 + (d * 911) % 30000
from generate_series(0, 29) d
on conflict do nothing;
insert into site.assistant_conversations (id, day, duration_seconds, topics)
select ('e0000000-0000-4000-8000-0050' || lpad(to_hex(d * 100 + c), 8, '0'))::uuid,
  (now() at time zone 'utc')::date - d, 60 + (c * 41) % 420,
  array[(array['pricing', 'features', 'organisations', 'learners', 'docs', 'demo'])[1 + (c + d) % 6]]
from generate_series(0, 29) d, lateral generate_series(1, 12 + (d * 5) % 15) c
on conflict do nothing;
insert into site.assistant_builtin_sources (key, enabled, updated_at, updated_by)
values ('pages', true, now() - interval '20 days', 'Robin Vale'), ('handbooks', true, now() - interval '20 days', 'Robin Vale'),
  ('company', true, now() - interval '20 days', 'Robin Vale'), ('prices', true, now() - interval '20 days', 'Robin Vale')
on conflict do nothing;

insert into site.assistant_link_domains (host, note, updated_at, updated_by)
values ('help.example.com', 'Help centre of the company', now() - interval '18 days', 'Robin Vale'),
  ('blog.example.com', 'Company blog', now() - interval '18 days', 'Robin Vale')
on conflict do nothing;

insert into site.assistant_links (id, url, title, subpages, max_pages, enabled, updated_at, updated_by)
values
  ('d0000000-0000-4000-8000-005000000501', 'https://help.example.com/getting-started', 'Getting started guide', true, 30, true, '2026-11-12 09:30:00+00', 'Robin Vale'),
  ('d0000000-0000-4000-8000-005000000502', 'https://help.example.com/faq', 'Frequently asked questions', false, 20, true, '2026-11-14 10:00:00+00', 'Robin Vale'),
  ('d0000000-0000-4000-8000-005000000503', 'https://blog.example.com/release-notes', 'Release notes', true, 10, true, '2026-11-20 08:15:00+00', 'Robin Vale')
on conflict do nothing;

insert into site.assistant_link_state (link_id, link_version, read_at, pages, parts, skipped, error)
values
  ('d0000000-0000-4000-8000-005000000501', '2026-11-12 09:30:00+00', now() - interval '35 minutes', 18, 142, 2, null),
  ('d0000000-0000-4000-8000-005000000502', '2026-11-14 10:00:00+00', now() - interval '35 minutes', 1, 24, 0, null),
  ('d0000000-0000-4000-8000-005000000503', '2026-11-20 08:15:00+00', now() - interval '35 minutes', 0, 0, 0, 'The page answered 404 Not Found.')
on conflict do nothing;

insert into site.assistant_memory (id, language, question, answer, link, pinned, enabled, translations, translated_at, updated_at, updated_by)
values
  ('d0000000-0000-4000-8000-005000000601', 'en', 'Is there a free plan for organisations?',
    'Yes. Organisations start on the Free plan with no time limit. Larger plans add functions; prices are on the pricing page.', '/pricing', true, true,
    '{"de": {"question": "Gibt es einen kostenlosen Plan für Organisationen?", "answer": "Ja. Organisationen starten im Free-Plan ohne Zeitlimit. Größere Pläne bringen mehr Funktionen; die Preise stehen auf der Preisseite."}, "fr": {"question": "Existe-t-il une offre gratuite pour les organisations ?", "answer": "Oui. Les organisations commencent avec l''offre Free, sans limite de durée. Les offres supérieures ajoutent des fonctions ; les prix sont sur la page des tarifs."}, "es": {"question": "¿Hay un plan gratuito para organizaciones?", "answer": "Sí. Las organizaciones empiezan con el plan Free, sin límite de tiempo. Los planes mayores añaden funciones; los precios están en la página de precios."}, "it": {"question": "Esiste un piano gratuito per le organizzazioni?", "answer": "Sì. Le organizzazioni iniziano con il piano Free, senza limiti di tempo. I piani più grandi aggiungono funzioni; i prezzi sono nella pagina dei prezzi."}, "et": {"question": "Kas organisatsioonidele on tasuta pakett?", "answer": "Jah. Organisatsioonid alustavad tasuta paketiga ilma ajapiiranguta. Suuremad paketid lisavad funktsioone; hinnad on hinnalehel."}}',
    now() - interval '9 days', now() - interval '9 days', 'Robin Vale'),
  ('d0000000-0000-4000-8000-005000000602', 'en', 'Where is the data stored?',
    'All data is stored and processed in the European Union.', null, false, true,
    '{"de": {"question": "Wo werden die Daten gespeichert?", "answer": "Alle Daten werden in der Europäischen Union gespeichert und verarbeitet."}, "fr": {"question": "Où les données sont-elles stockées ?", "answer": "Toutes les données sont stockées et traitées dans l''Union européenne."}}',
    now() - interval '7 days', now() - interval '7 days', 'Robin Vale'),
  ('d0000000-0000-4000-8000-005000000603', 'de', 'Kann ich eine Demo buchen?',
    'Ja, über das Kontaktformular. Wir melden uns innerhalb von zwei Werktagen.', '/contact', false, true, '{}', null, now() - interval '2 days', 'Robin Vale')
on conflict do nothing;

insert into site.assistant_source_uses (day, source, uses)
select (now() at time zone 'utc')::date - d, s.source, s.base + (d * 3) % 7
from generate_series(0, 29) d,
  (values ('pages', 9), ('handbooks', 6), ('company', 1), ('prices', 4),
    ('link:d0000000-0000-4000-8000-005000000501', 3), ('link:d0000000-0000-4000-8000-005000000502', 1),
    ('memory:d0000000-0000-4000-8000-005000000601', 2), ('memory:d0000000-0000-4000-8000-005000000602', 0)) as s(source, base)
on conflict do nothing;
insert into site.assistant_trials (id, question, locale, with_answer, requested_by, requested_at, state, started_at, done_at, found, topic, answer, model, error)
values
  ('d0000000-0000-4000-8000-005000000701', 'Gibt es einen kostenlosen Plan für Organisationen?', 'de', true, 'Robin Vale', now() - interval '40 minutes', 'done',
    now() - interval '40 minutes', now() - interval '39 minutes 54 seconds',
    '[{"source": "memory:d0000000-0000-4000-8000-005000000601", "title": "Is there a free plan for organisations?", "url": "/pricing", "used": true, "memory": true},
      {"source": "prices", "title": "Prices", "url": "/pricing", "used": true},
      {"source": "pages", "title": "For organisations", "url": "/organisations", "used": false},
      {"source": "link:d0000000-0000-4000-8000-005000000502", "title": "Frequently asked questions", "url": "https://help.example.com/faq", "used": false}]',
    'pricing', 'Ja! Organisationen starten im Free-Plan, ohne Zeitlimit. Größere Pläne bringen mehr Funktionen – die Preise findest du auf der Preisseite.', 'mistral-medium-latest', null),
  ('d0000000-0000-4000-8000-005000000702', 'How do I add trainers to my organisation?', 'en', false, 'Robin Vale', now() - interval '2 hours', 'done',
    now() - interval '2 hours', now() - interval '1 hour 59 minutes 58 seconds',
    '[{"source": "handbooks", "title": "Managing people", "url": "https://docs.example.com/manage/people", "used": false},
      {"source": "link:d0000000-0000-4000-8000-005000000501", "title": "Getting started guide", "url": "https://help.example.com/getting-started", "used": false}]',
    'organisations', null, null, null),
  ('d0000000-0000-4000-8000-005000000703', 'Was kostet die Pro-Version?', 'de', true, 'Robin Vale', now() - interval '1 day', 'failed',
    now() - interval '1 day', now() - interval '1 day' + interval '20 seconds', null, 'pricing', null, null, 'No chat model answered: mistral timed out, openai answered 429.')
on conflict do nothing;
