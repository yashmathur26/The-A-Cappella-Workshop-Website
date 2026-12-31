-- Records when each camper's student questionnaire was sent. Safe to run twice.
alter table public.camper_forms
  add column if not exists questionnaire jsonb
  check (jsonb_typeof(questionnaire) = 'object' and pg_column_size(questionnaire) < 1024);
