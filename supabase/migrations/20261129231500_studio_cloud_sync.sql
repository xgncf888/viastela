-- Not applied to the hosted project. The connector applies this after review.
-- Cloud sync tables for Studio modules: bookkeeping & wish vault, 1-minute time blocks
-- & 10,000-hour mastery goals, and life milestones, OKRs & daily habits.
-- Every table enforces user_id = auth.uid() via RLS, ON DELETE CASCADE on auth.users,
-- touch_updated_at, assign_auth_user_id, and *_00_forbid_update_deleted on soft-deletable rows.

-- 1. Ledger transactions (granular per-entry sync across phone and desktop)
create table public.ledger_transactions (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  kind text not null,
  amount_cny numeric(14, 2) not null,
  category_id text not null,
  account_id text not null,
  to_account_id text,
  note text not null default '',
  local_day date not null,
  owner text not null default 'me',
  ledger_id text not null default 'ledger-daily',
  recurring_rule_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, id),
  constraint ledger_tx_id_present check (char_length(btrim(id)) between 1 and 120),
  constraint ledger_tx_kind_valid check (kind in ('expense', 'income', 'transfer')),
  constraint ledger_tx_amount_positive check (amount_cny > 0),
  constraint ledger_tx_owner_valid check (owner in ('me', 'partner', 'shared')),
  constraint ledger_tx_note_length check (char_length(note) <= 240)
);

comment on table public.ledger_transactions is
  'Per-transaction bookkeeping entries synced across devices. Soft-deleted via deleted_at.';

create index ledger_transactions_active_user_day_idx
  on public.ledger_transactions (user_id, local_day desc, created_at desc)
  where deleted_at is null;

create trigger ledger_transactions_assign_user
before insert or update on public.ledger_transactions
for each row execute function public.assign_auth_user_id();

create trigger ledger_transactions_touch_updated_at
before insert or update on public.ledger_transactions
for each row execute function public.touch_updated_at();

create trigger ledger_transactions_00_forbid_update_deleted
before update on public.ledger_transactions
for each row execute function public.forbid_update_deleted();

alter table public.ledger_transactions enable row level security;

create policy ledger_transactions_select on public.ledger_transactions
for select to authenticated
using (user_id = (select auth.uid()));

create policy ledger_transactions_insert on public.ledger_transactions
for insert to authenticated
with check (user_id = (select auth.uid()));

create policy ledger_transactions_update on public.ledger_transactions
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

revoke all on table public.ledger_transactions from public, anon, authenticated;
grant select, insert, update on table public.ledger_transactions to authenticated;

-- 2. Ledger & wish-vault settings (one row per user; no soft delete, deleted on auth.users cascade)
create table public.ledger_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  monthly_budget_cny numeric(14, 2) not null default 6000,
  currency_symbol text not null default '¥',
  ledger_books jsonb not null default '[]'::jsonb,
  recurring_rules jsonb not null default '[]'::jsonb,
  wealth_plan jsonb not null default '{}'::jsonb,
  couple_profile jsonb not null default '{}'::jsonb,
  quick_presets jsonb not null default '[]'::jsonb,
  account_initial_balances jsonb not null default '{}'::jsonb,
  chat_messages jsonb not null default '[]'::jsonb,
  pledge_vault jsonb not null default '{}'::jsonb,
  sanctuary_stage jsonb not null default '{}'::jsonb,
  time_capsules jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  constraint ledger_settings_budget_positive check (monthly_budget_cny >= 100),
  constraint ledger_settings_currency_present check (char_length(btrim(currency_symbol)) between 1 and 8)
);

comment on table public.ledger_settings is
  'Per-user bookkeeping books, budgets, recurring rules, wealth plan, and wish-vault settings.';

create trigger ledger_settings_assign_user
before insert or update on public.ledger_settings
for each row execute function public.assign_auth_user_id();

create trigger ledger_settings_touch_updated_at
before insert or update on public.ledger_settings
for each row execute function public.touch_updated_at();

alter table public.ledger_settings enable row level security;

create policy ledger_settings_select on public.ledger_settings
for select to authenticated
using (user_id = (select auth.uid()));

create policy ledger_settings_insert on public.ledger_settings
for insert to authenticated
with check (user_id = (select auth.uid()));

create policy ledger_settings_update on public.ledger_settings
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

revoke all on table public.ledger_settings from public, anon, authenticated;
grant select, insert, update on table public.ledger_settings to authenticated;

-- 3. 1-minute precision time blocks
create table public.time_blocks (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  local_day date not null,
  start_minute integer not null,
  end_minute integer not null,
  duration_minutes integer not null,
  category text not null,
  title text not null,
  goal_id text,
  note text,
  recorded_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, id),
  constraint time_blocks_id_present check (char_length(btrim(id)) between 1 and 120),
  constraint time_blocks_minute_bounds check (
    start_minute between 0 and 1439
    and end_minute between 1 and 1440
    and end_minute > start_minute
    and duration_minutes between 1 and 1440
  ),
  constraint time_blocks_category_valid check (
    category in ('study', 'fitness', 'deep-work', 'life', 'rest')
  ),
  constraint time_blocks_title_present check (char_length(btrim(title)) between 1 and 120)
);

comment on table public.time_blocks is
  '24-hour minute-precision time blocks synced across devices.';

create index time_blocks_active_user_day_idx
  on public.time_blocks (user_id, local_day desc, start_minute asc)
  where deleted_at is null;

create trigger time_blocks_assign_user
before insert or update on public.time_blocks
for each row execute function public.assign_auth_user_id();

create trigger time_blocks_touch_updated_at
before insert or update on public.time_blocks
for each row execute function public.touch_updated_at();

create trigger time_blocks_00_forbid_update_deleted
before update on public.time_blocks
for each row execute function public.forbid_update_deleted();

alter table public.time_blocks enable row level security;

create policy time_blocks_select on public.time_blocks
for select to authenticated
using (user_id = (select auth.uid()));

create policy time_blocks_insert on public.time_blocks
for insert to authenticated
with check (user_id = (select auth.uid()));

create policy time_blocks_update on public.time_blocks
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

revoke all on table public.time_blocks from public, anon, authenticated;
grant select, insert, update on table public.time_blocks to authenticated;

-- 4. 10,000-hour mastery goals
create table public.mastery_goals (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  title text not null,
  category text not null,
  target_hours numeric(10, 2) not null default 10000,
  daily_target_minutes integer not null default 60,
  prior_hours numeric(10, 2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, id),
  constraint mastery_goals_id_present check (char_length(btrim(id)) between 1 and 120),
  constraint mastery_goals_title_present check (char_length(btrim(title)) between 1 and 120),
  constraint mastery_goals_category_valid check (
    category in ('study', 'fitness', 'deep-work', 'life', 'rest')
  ),
  constraint mastery_goals_hours_valid check (
    target_hours > 0 and daily_target_minutes between 1 and 1440 and prior_hours >= 0
  )
);

comment on table public.mastery_goals is
  'Long-horizon 10,000-hour mastery goals synced across devices.';

create trigger mastery_goals_assign_user
before insert or update on public.mastery_goals
for each row execute function public.assign_auth_user_id();

create trigger mastery_goals_touch_updated_at
before insert or update on public.mastery_goals
for each row execute function public.touch_updated_at();

create trigger mastery_goals_00_forbid_update_deleted
before update on public.mastery_goals
for each row execute function public.forbid_update_deleted();

alter table public.mastery_goals enable row level security;

create policy mastery_goals_select on public.mastery_goals
for select to authenticated
using (user_id = (select auth.uid()));

create policy mastery_goals_insert on public.mastery_goals
for insert to authenticated
with check (user_id = (select auth.uid()));

create policy mastery_goals_update on public.mastery_goals
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

revoke all on table public.mastery_goals from public, anon, authenticated;
grant select, insert, update on table public.mastery_goals to authenticated;

-- 5. Life milestones & countdowns
create table public.life_milestones (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  title text not null,
  target_date date not null,
  category text not null,
  recurring_annual boolean not null default false,
  prep_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, id),
  constraint life_milestones_id_present check (char_length(btrim(id)) between 1 and 120),
  constraint life_milestones_title_present check (char_length(btrim(title)) between 1 and 120),
  constraint life_milestones_category_valid check (
    category in ('love', 'birthday', 'career', 'countdown', 'life')
  )
);

comment on table public.life_milestones is
  'Anniversaries, birthdays, and countdown milestones synced across devices.';

create trigger life_milestones_assign_user
before insert or update on public.life_milestones
for each row execute function public.assign_auth_user_id();

create trigger life_milestones_touch_updated_at
before insert or update on public.life_milestones
for each row execute function public.touch_updated_at();

create trigger life_milestones_00_forbid_update_deleted
before update on public.life_milestones
for each row execute function public.forbid_update_deleted();

alter table public.life_milestones enable row level security;

create policy life_milestones_select on public.life_milestones
for select to authenticated
using (user_id = (select auth.uid()));

create policy life_milestones_insert on public.life_milestones
for insert to authenticated
with check (user_id = (select auth.uid()));

create policy life_milestones_update on public.life_milestones
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

revoke all on table public.life_milestones from public, anon, authenticated;
grant select, insert, update on table public.life_milestones to authenticated;

-- 6. Quarterly OKR objectives & key results
create table public.okr_objectives (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  period text not null,
  title text not null,
  category text not null,
  confidence integer not null default 8,
  key_results jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, id),
  constraint okr_objectives_id_present check (char_length(btrim(id)) between 1 and 120),
  constraint okr_objectives_title_present check (char_length(btrim(title)) between 1 and 160),
  constraint okr_objectives_category_valid check (
    category in ('health', 'career', 'wealth', 'growth', 'life')
  ),
  constraint okr_objectives_confidence_range check (confidence between 1 and 10)
);

comment on table public.okr_objectives is
  'Quarterly OKR objectives and embedded key_results JSON array synced across devices.';

create trigger okr_objectives_assign_user
before insert or update on public.okr_objectives
for each row execute function public.assign_auth_user_id();

create trigger okr_objectives_touch_updated_at
before insert or update on public.okr_objectives
for each row execute function public.touch_updated_at();

create trigger okr_objectives_00_forbid_update_deleted
before update on public.okr_objectives
for each row execute function public.forbid_update_deleted();

alter table public.okr_objectives enable row level security;

create policy okr_objectives_select on public.okr_objectives
for select to authenticated
using (user_id = (select auth.uid()));

create policy okr_objectives_insert on public.okr_objectives
for insert to authenticated
with check (user_id = (select auth.uid()));

create policy okr_objectives_update on public.okr_objectives
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

revoke all on table public.okr_objectives from public, anon, authenticated;
grant select, insert, update on table public.okr_objectives to authenticated;

-- 7. Daily habit check-ins
create table public.habit_checkins (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  title text not null,
  category text not null,
  weekly_target_days integer not null default 7,
  completed_days text[] not null default '{}'::text[],
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, id),
  constraint habit_checkins_id_present check (char_length(btrim(id)) between 1 and 120),
  constraint habit_checkins_title_present check (char_length(btrim(title)) between 1 and 120),
  constraint habit_checkins_category_valid check (
    category in ('health', 'career', 'wealth', 'growth', 'life')
  ),
  constraint habit_checkins_weekly_range check (weekly_target_days between 1 and 7)
);

comment on table public.habit_checkins is
  'Daily micro-habits and completed YYYY-MM-DD day lists synced across devices.';

create trigger habit_checkins_assign_user
before insert or update on public.habit_checkins
for each row execute function public.assign_auth_user_id();

create trigger habit_checkins_touch_updated_at
before insert or update on public.habit_checkins
for each row execute function public.touch_updated_at();

create trigger habit_checkins_00_forbid_update_deleted
before update on public.habit_checkins
for each row execute function public.forbid_update_deleted();

alter table public.habit_checkins enable row level security;

create policy habit_checkins_select on public.habit_checkins
for select to authenticated
using (user_id = (select auth.uid()));

create policy habit_checkins_insert on public.habit_checkins
for insert to authenticated
with check (user_id = (select auth.uid()));

create policy habit_checkins_update on public.habit_checkins
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

revoke all on table public.habit_checkins from public, anon, authenticated;
grant select, insert, update on table public.habit_checkins to authenticated;
