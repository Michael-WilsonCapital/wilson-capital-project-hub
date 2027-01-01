alter table projects add column if not exists archived_at timestamptz;
alter table projects add column if not exists archived_by text;

create table if not exists tasks (
  scope text not null,
  id text not null,
  project_id text not null,
  title text not null,
  status text not null default 'open',
  critical boolean not null default false,
  due_date date,
  due_label text not null default '',
  court text not null default 'Michael',
  external_party text not null default '',
  is_decision boolean not null default false,
  source_email_url text,
  source_email_label text,
  comments jsonb not null default '[]'::jsonb,
  direction text not null default 'We Owe',
  notes text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Seed',
  updated_by_sub text,
  archived_at timestamptz,
  archived_by text,
  primary key (scope, id)
);

create table if not exists activity_log (
  scope text not null,
  id text not null,
  actor text not null,
  action text not null,
  project_id text,
  project_name text not null default '',
  title text not null default '',
  detail text not null default '',
  created_at timestamptz not null default now(),
  primary key (scope, id)
);

create table if not exists milestones (
  scope text not null,
  id text not null,
  project_id text not null,
  kind text not null,
  title text not null,
  due_date date,
  due_label text not null default '',
  notes text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Seed',
  primary key (scope, id)
);

create table if not exists draws (
  scope text not null,
  id text not null,
  project_id text not null,
  kind text not null,
  label text not null,
  vendor text not null default '',
  amount text not null default '',
  status text not null default 'Submitted',
  submitted_on text not null default '',
  funded_on text not null default '',
  notes text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Seed',
  primary key (scope, id)
);

create table if not exists budgets (
  scope text not null,
  project_id text not null,
  budget text not null default '',
  actual text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Seed',
  primary key (scope, project_id)
);

create table if not exists contacts (
  scope text not null,
  id text not null,
  name text not null,
  firm text not null default '',
  role text not null default '',
  category text not null default 'Brokers / Consultants',
  email text not null default '',
  phone text not null default '',
  project_ids jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Seed',
  primary key (scope, id)
);

create table if not exists entitlements (
  scope text not null,
  id text not null,
  project_id text not null,
  kind text not null,
  agency text not null default '',
  status text not null default 'Not Started',
  target_date date,
  target_label text not null default '',
  notes text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Seed',
  primary key (scope, id)
);

create table if not exists pursuits (
  scope text not null,
  id text not null,
  name text not null,
  location text not null default '',
  scale text not null default '',
  summary text not null default '',
  next_step text not null default '',
  status text not null default 'Under Review',
  archived boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Seed',
  primary key (scope, id)
);

create table if not exists hub_roles (
  scope text not null,
  email text not null,
  role text not null,
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Seed',
  primary key (scope, email)
);

create index if not exists tasks_scope_project_idx on tasks (scope, project_id);
create index if not exists tasks_scope_due_idx on tasks (scope, due_date);
create index if not exists activity_scope_created_idx on activity_log (scope, created_at);
