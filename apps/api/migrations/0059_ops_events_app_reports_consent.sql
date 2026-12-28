-- deploy: expand (the wording of one reason of the retention plan; no table or column changes; ADR 0053, amendment of
do $$
begin
  if to_regclass('platform.platform_retention_plan') is null then
    return;
  end if;
  update platform.platform_retention_plan set basis =
    'Errors and warnings of the platform''s servers and pages, grouped by kind, for fault finding and security '
    '(Art. 6(1)(f), Art. 32 GDPR): redacted, no content. Browser error reports carry the page''s pattern and the '
    'browser''s version. The learning app''s crash and error reports only with the person''s explicit consent, '
    'off by default (Art. 5(3) ePrivacy, Art. 6(1)(a) GDPR), and without personal data. Only an organisation''s id, '
    'never a person''s. 90 days after a kind was last seen only its counts stay.'
  where kind = 'ops_events';
end $$;
