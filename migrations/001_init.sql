create table if not exists hub_meta (
  scope text not null,
  key text not null,
  value text not null,
  primary key (scope, key)
);

create table if not exists projects (
  scope text not null,
  id text not null,
  name text not null,
  location text not null default '',
  stage text not null,
  scale text not null default '',
  next_milestone text not null default '',
  milestone_target text not null default '',
  budget_spent text not null default '',
  last_updated text not null default '',
  data_room text,
  status text not null default '',
  needs_confirmation jsonb not null default '[]'::jsonb,
  contacts text not null default '',
  notes text not null default '',
  image_src text,
  image_alt text,
  image_fit text not null default 'cover',
  sort_order integer not null default 0,
  archived boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Seed',
  updated_by_sub text,
  primary key (scope, id)
);

create table if not exists pending_items (
  scope text not null,
  id text not null,
  project_id text not null,
  title text not null,
  due text not null default '',
  direction text not null,
  court text not null,
  court_label text not null default '',
  notes text not null default '',
  priority text not null default 'Normal',
  overdue boolean not null default false,
  due_in_7d boolean not null default false,
  due_in_30d boolean not null default false,
  critical boolean not null default false,
  done boolean not null default false,
  archived boolean not null default false,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Seed',
  updated_by_sub text,
  primary key (scope, id)
);

create table if not exists deadlines (
  scope text not null,
  id text not null,
  project_id text,
  project_name text not null,
  date_label text not null default '',
  window_key text not null default '30d',
  critical boolean not null default false,
  stage text not null default '',
  title text not null,
  court text not null default '',
  owners jsonb not null default '[]'::jsonb,
  direction text not null default 'Deadline',
  note text not null default '',
  status_label text,
  status_tone text,
  done boolean not null default false,
  archived boolean not null default false,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Seed',
  updated_by_sub text,
  primary key (scope, id)
);

create table if not exists contracts (
  scope text not null,
  id text not null,
  project_id text not null,
  project_name text not null,
  category text not null,
  name text not null,
  counterparty text not null default '',
  terms text not null default '',
  deadline text not null default '',
  status text not null default '',
  tone text,
  archived boolean not null default false,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Seed',
  updated_by_sub text,
  primary key (scope, id)
);

create table if not exists debt_facilities (
  scope text not null,
  id text not null,
  project_name text not null,
  facility text not null,
  closed_date text not null default '',
  amount text not null default '',
  funded_or_balance text not null default '',
  pending_and_covenants text not null default '',
  status text not null default '',
  sort_order integer not null default 0,
  primary key (scope, id)
);

create table if not exists mud_summaries (
  scope text not null,
  id text not null,
  mud text not null,
  project_name text not null,
  team text not null default '',
  latest text not null default '',
  next_meeting text not null default '',
  funding text not null default '',
  sort_order integer not null default 0,
  primary key (scope, id)
);

create index if not exists pending_items_scope_project_idx on pending_items (scope, project_id);
create index if not exists deadlines_scope_project_idx on deadlines (scope, project_id);
create index if not exists contracts_scope_project_idx on contracts (scope, project_id);
