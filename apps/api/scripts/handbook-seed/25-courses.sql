insert into material_standard_entries (id, category, names, units, unit_price_cents, link, picture, position, archived, updated_at, picture_queued, picture_error)
values
  ('d0000000-0000-4000-8000-002500000001', 'paper',
    '{"en":"Drawing paper A4, 120 g","de":"Zeichenpapier A4, 120 g","fr":"Papier à dessin A4, 120 g","es":"Papel de dibujo A4, 120 g","it":"Carta da disegno A4, 120 g","et":"Joonistuspaber A4, 120 g"}',
    '{"en":"sheet","de":"Blatt","fr":"feuille","es":"hoja","it":"foglio","et":"leht"}',
    8, 'https://shop.example.com/drawing-paper-a4', 'platform/ai-7f3k2m9q4x8b1n6c.jpg', 1, false, now() - interval '20 days', false, null),
  ('d0000000-0000-4000-8000-002500000002', 'writing',
    '{"en":"Coloured pencils, set of 24","de":"Buntstifte, 24er-Set","fr":"Crayons de couleur, lot de 24","es":"Lápices de colores, set de 24","it":"Matite colorate, set da 24","et":"Värvipliiatsid, 24 tk"}',
    '{"en":"set","de":"Set","fr":"lot","es":"set","it":"set","et":"komplekt"}',
    790, 'https://shop.example.com/coloured-pencils-24', 'platform/ai-p2w8r4t6y1u3i5o7.jpg', 2, false, now() - interval '20 days', false, null),
  ('d0000000-0000-4000-8000-002500000003', 'painting',
    '{"en":"Watercolour paint box, 12 colours","de":"Aquarellkasten, 12 Farben","fr":"Boîte d''aquarelle, 12 couleurs","es":"Caja de acuarelas, 12 colores","it":"Scatola di acquerelli, 12 colori","et":"Akvarellikarp, 12 värvi"}',
    '{"en":"box","de":"Kasten","fr":"boîte","es":"caja","it":"scatola","et":"karp"}',
    1250, 'https://shop.example.com/watercolour-box-12', 'platform/Xq7Lm2Pz9Rt4Wv6Yb.png', 3, false, now() - interval '9 days', false, null),
  ('d0000000-0000-4000-8000-002500000004', 'crafting',
    '{"en":"Glue stick, 40 g","de":"Klebestift, 40 g","fr":"Bâton de colle, 40 g","es":"Barra de pegamento, 40 g","it":"Colla stick, 40 g","et":"Liimipulk, 40 g"}',
    '{"en":"piece","de":"Stück","fr":"pièce","es":"unidad","it":"pezzo","et":"tk"}',
    195, null, null, 4, false, now() - interval '1 hour', true, null),
  ('d0000000-0000-4000-8000-002500000005', 'modelling',
    '{"en":"Modelling clay, 500 g","de":"Modelliermasse, 500 g","fr":"Pâte à modeler, 500 g","es":"Arcilla para modelar, 500 g","it":"Pasta da modellare, 500 g","et":"Modelleerimissavi, 500 g"}',
    '{"en":"pack","de":"Packung","fr":"paquet","es":"paquete","it":"confezione","et":"pakk"}',
    420, 'https://crafts.example.org/modelling-clay', null, 5, false, now() - interval '4 days', false, null),
  ('d0000000-0000-4000-8000-002500000006', 'textile',
    '{"en":"Felt sheets, assorted colours","de":"Filzplatten, bunt gemischt","fr":"Feuilles de feutrine, couleurs assorties","es":"Láminas de fieltro, colores surtidos","it":"Fogli di feltro, colori assortiti","et":"Viltlehed, eri värvi"}',
    '{"en":"sheet","de":"Platte","fr":"feuille","es":"lámina","it":"foglio","et":"leht"}',
    60, 'https://crafts.example.org/felt-sheets', null, 6, false, now() - interval '2 days', false, 'the picture service refused the request'),
  ('d0000000-0000-4000-8000-002500000007', 'safety',
    '{"en":"Safety scissors","de":"Kinderschere","fr":"Ciseaux à bouts ronds","es":"Tijeras de seguridad","it":"Forbici con punta arrotondata","et":"Turvakäärid"}',
    '{"en":"pair","de":"Stück","fr":"paire","es":"unidad","it":"paio","et":"tk"}',
    240, 'https://shop.example.com/safety-scissors', 'platform/ai-s9d8f7g6h5j4k3l2.jpg', 7, false, now() - interval '20 days', false, null),
  ('d0000000-0000-4000-8000-002500000008', 'tech',
    '{"en":"Breadboard, 830 points","de":"Steckbrett, 830 Kontakte","fr":"Plaque d''essai, 830 points","es":"Placa de pruebas, 830 puntos","it":"Breadboard, 830 punti","et":"Makettplaat, 830 punkti"}',
    '{"en":"piece","de":"Stück","fr":"pièce","es":"unidad","it":"pezzo","et":"tk"}',
    390, 'https://electronics.example.com/breadboard-830', 'platform/Bb830Qe5Tr7Yu9Io1.webp', 8, false, now() - interval '6 days', false, null),
  ('d0000000-0000-4000-8000-002500000009', 'office',
    '{"en":"Ring binder A4","de":"Ringordner A4","fr":"Classeur à anneaux A4","es":"Carpeta de anillas A4","it":"Raccoglitore ad anelli A4","et":"Rõngaskaaned A4"}',
    '{"en":"piece","de":"Stück","fr":"pièce","es":"unidad","it":"pezzo","et":"tk"}',
    null, null, null, 9, false, now() - interval '30 days', false, null),
  ('d0000000-0000-4000-8000-002500000010', 'office',
    '{"en":"Overhead transparency film","de":"Overheadfolie","fr":"Transparent pour rétroprojecteur","es":"Transparencia para retroproyector","it":"Lucido per lavagna luminosa","et":"Grafoprojektori kile"}',
    '{"en":"sheet","de":"Blatt","fr":"feuille","es":"hoja","it":"foglio","et":"leht"}',
    35, null, null, 10, true, now() - interval '60 days', false, null)
on conflict do nothing;
insert into creative_settings (scope_key, tenant_id, enabled, updated_at)
values ('platform', null, true, now() - interval '40 days')
on conflict do nothing;
insert into creative_trainers (account_id, assigned_by, created_at)
values
  ('b0000000-0000-4000-8000-000000000010', null, now() - interval '40 days'),
  ('b0000000-0000-4000-8000-000000000011', null, now() - interval '12 days')
on conflict do nothing;
insert into commons_api_sources (kind, enabled, api_key, contact, settings, updated_at)
values
  ('wikipedia', true, null, 'courses@example.org', '{"languages":["de","en","fr","es","it","et"],"fields":null,"trust":"general","perMinute":60}', now() - interval '25 days'),
  ('eurlex', true, null, null, '{"languages":["de","en","fr","es","it","et"],"fields":["law","tax","business","security","health"],"trust":"official","perMinute":30}', now() - interval '25 days'),
  ('gesetze', true, null, null, '{"languages":["de"],"fields":["law","tax","business","security","health"],"trust":"official","perMinute":30}', now() - interval '25 days'),
  ('openalex', true, null, 'courses@example.org', '{"languages":["en","de","fr","es","it"],"fields":["science","health","tech","business","security"],"trust":"expert","perMinute":60}', now() - interval '18 days'),
  ('cisa_kev', true, null, null, '{"languages":["en"],"fields":["security","tech"],"trust":"official","perMinute":10}', now() - interval '18 days'),
  ('microsoft_learn', true, null, null, '{"languages":["en"],"fields":["tech","product","security"],"trust":"official","perMinute":30}', now() - interval '10 days'),
  ('europepmc', false, null, null, '{"languages":["en"],"fields":["health","science"],"trust":"expert","perMinute":60}', now() - interval '10 days')
on conflict do nothing;
insert into platform.knowledge_providers (id, tenant_id, name, protocol, endpoint, auth_header, secret, config, rights, duties, cautions, terms_url, contract, trust, languages, enabled, cost_per_call, monthly_eur, created_at, updated_at)
values
  ('d0000000-0000-4000-8000-002500000101', null, 'Northwind Legal Library', 'rest', 'https://api.northwind-legal.example.com/v2/search', 'Authorization', null,
    '{"method":"GET","queryParam":"q","params":{"lang":"en","limit":"10"},"resultsPath":"data.items","titlePath":"title","urlPath":"link","textPath":"abstract"}',
    'Facts from the library''s commentaries, in our own words, for training courses. No full-text copies.',
    '{"Name the publisher and the work","No quotes longer than 300 characters"}',
    'The subscription ends on 31 December; renew it before then.',
    'https://northwind-legal.example.com/terms', 'Subscription 2026, contract NL-2026-114: up to 2,000 calls a year.',
    'expert', '{en,de}', true, 0.04, 60, now() - interval '50 days', now() - interval '8 days'),
  ('d0000000-0000-4000-8000-002500000102', null, 'Fieldnotes Science Digest', 'mcp', 'https://mcp.fieldnotes.example.org/mcp', null, null,
    '{"searchTool":"search_articles","queryArg":"query","fetchTool":"get_article","urlArg":"url","resultsPath":"","titlePath":"title","urlPath":"url","textPath":"summary"}',
    'Article summaries for course research; name the journal.',
    '{"Name the journal and the article"}',
    null, 'https://fieldnotes.example.org/licence', null,
    'expert', '{en}', false, 0, null, now() - interval '3 days', now() - interval '3 days')
on conflict do nothing;
insert into platform.knowledge_provider_calls (provider_id, tenant_id, at, cost_eur, hits)
select 'd0000000-0000-4000-8000-002500000101', null, greatest(date_trunc('month', now()), now() - (n || ' hours')::interval), 0.04, 8
from generate_series(1, 37) n
where not exists (select 1 from platform.knowledge_provider_calls where provider_id = 'd0000000-0000-4000-8000-002500000101');
insert into platform.knowledge_provider_calls (provider_id, tenant_id, at, cost_eur, hits)
select 'd0000000-0000-4000-8000-002500000102', null, now() - interval '3 days', 0, 5
where not exists (select 1 from platform.knowledge_provider_calls where provider_id = 'd0000000-0000-4000-8000-002500000102');
insert into commons_trust_list (host, trust, license, group_name, note, created_at, fields, kind, refresh_days)
values
  ('lawcommentary.example.org', 'expert', 'copyrighted', 'Northwind', 'The commentaries of the library we subscribe to (Knowledge providers).', now() - interval '50 days', '{law,tax}', 'textbook', null),
  ('docs.example.com', 'official', 'open_docs', null, 'The vendor''s own product documentation.', now() - interval '30 days', '{product,tech}', 'vendor', null),
  ('safety.example.org', 'official', 'official_work', 'Example safety agency', null, now() - interval '22 days', '{health,security}', 'authority', 7),
  ('forum.example.com', 'low', null, null, 'Community forum: answers are often out of date.', now() - interval '15 days', null, 'blog', null)
on conflict do nothing;
insert into commons_terms (id, domain, language, term, rendering, kind, fixed, created_at, updated_at)
values
  ('d0000000-0000-4000-8000-002500000201', 'tech', 'de', 'pull request', 'Pull Request', 'original', false, now() - interval '40 days', now() - interval '40 days'),
  ('d0000000-0000-4000-8000-002500000202', 'tech', 'de', 'commit', 'Commit', 'original', false, now() - interval '40 days', now() - interval '40 days'),
  ('d0000000-0000-4000-8000-002500000203', 'tech', 'fr', 'cloud computing', 'informatique en nuage', 'official', true, now() - interval '35 days', now() - interval '6 days'),
  ('d0000000-0000-4000-8000-002500000204', 'tech', 'it', 'machine learning', 'apprendimento automatico', 'introduced', false, now() - interval '33 days', now() - interval '33 days'),
  ('d0000000-0000-4000-8000-002500000205', 'law', 'de', 'data controller', 'Verantwortlicher', 'official', false, now() - interval '30 days', now() - interval '30 days'),
  ('d0000000-0000-4000-8000-002500000206', 'law', 'et', 'data controller', 'vastutav töötleja', 'official', false, now() - interval '30 days', now() - interval '30 days'),
  ('d0000000-0000-4000-8000-002500000207', 'law', 'fr', 'data processor', 'sous-traitant', 'official', false, now() - interval '30 days', now() - interval '30 days'),
  ('d0000000-0000-4000-8000-002500000208', 'security', 'de', 'phishing', 'Phishing', 'introduced', false, now() - interval '21 days', now() - interval '21 days'),
  ('d0000000-0000-4000-8000-002500000209', 'security', 'es', 'firewall', 'cortafuegos', 'introduced', true, now() - interval '21 days', now() - interval '2 days'),
  ('d0000000-0000-4000-8000-002500000210', 'product', 'de', 'Microsoft Teams', 'Microsoft Teams', 'product', false, now() - interval '14 days', now() - interval '14 days'),
  ('d0000000-0000-4000-8000-002500000211', 'science', 'en', 'peer review', 'peer review', 'original', false, now() - interval '10 days', now() - interval '10 days'),
  ('d0000000-0000-4000-8000-002500000212', 'health', 'de', 'hand hygiene', 'Händehygiene', 'official', false, now() - interval '5 days', now() - interval '5 days')
on conflict do nothing;
insert into search_connections (id, tenant_id, vendor, name, api_key, key_hint, position, price_per_1000, monthly_budget_eur, checked_at, check_error, created_at, updated_at)
values
  ('d0000000-0000-4000-8000-002500000301', null, 'mojeek', 'Mojeek', '', 'mj7Qk2…9xPa', 0, 2.30, 40, now() - interval '2 days', null, now() - interval '60 days', now() - interval '2 days'),
  ('d0000000-0000-4000-8000-002500000302', null, 'brave', 'Brave Search (fallback)', '', 'BSAx4r…t0Lw', 1, 4.60, 15, now() - interval '1 day', 'Brave Search: rate limit reached', now() - interval '60 days', now() - interval '1 day')
on conflict do nothing;
insert into search_usage (connection_id, queries, cost_eur, created_at)
select 'd0000000-0000-4000-8000-002500000301', q, q * 0.0023, greatest(date_trunc('month', now()), now() - (d || ' days')::interval)
from (values (1, 96), (3, 141), (8, 120), (12, 55)) v(d, q)
where not exists (select 1 from search_usage where connection_id = 'd0000000-0000-4000-8000-002500000301');
insert into search_usage (connection_id, queries, cost_eur, created_at)
select 'd0000000-0000-4000-8000-002500000302', 23, 23 * 0.0046, now() - interval '3 days'
where not exists (select 1 from search_usage where connection_id = 'd0000000-0000-4000-8000-002500000302');
