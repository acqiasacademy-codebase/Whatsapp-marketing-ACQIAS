-- Per-recipient values for dynamic URL CTA buttons in Meta-approved templates.
alter table public.campaigns
  add column if not exists button_variable_mapping jsonb not null default '[]'::jsonb;
