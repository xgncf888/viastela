-- Covers supabase/migrations/20261129231500_studio_cloud_sync.sql.
-- Data is made-up only (18.50, 2800, fictional titles).
-- Role changes happen in this script with `set local role`.
-- Postgres rejects SET ROLE inside a security-definer function, so there is no helper that switches role.
begin;

create schema if not exists tests;

-- Inserts into auth.users only. Does not change the session role.
create or replace function tests.create_supabase_user(identifier text, email text)
returns uuid
language plpgsql
set search_path = auth, public, extensions, pg_temp
as $$
declare
  user_id uuid := gen_random_uuid();
  col record;
  insert_cols text[] := array[
    'id', 'email', 'aud', 'role', 'instance_id',
    'raw_app_meta_data', 'raw_user_meta_data', 'created_at', 'updated_at', 'email_confirmed_at'
  ];
  insert_vals text[] := array[
    quote_literal(user_id::text) || '::uuid',
    quote_literal(email),
    quote_literal('authenticated'),
    quote_literal('authenticated'),
    quote_literal('00000000-0000-0000-0000-000000000000') || '::uuid',
    quote_literal('{"provider":"email","providers":["email"]}') || '::jsonb',
    quote_literal(jsonb_build_object('test_identifier', identifier)::text) || '::jsonb',
    'now()', 'now()', 'now()'
  ];
begin
  for col in
    select column_name, data_type
    from information_schema.columns
    where table_schema = 'auth'
      and table_name = 'users'
      and is_nullable = 'NO'
      and column_default is null
      and is_generated = 'NEVER'
      and column_name <> all (insert_cols)
  loop
    insert_cols := insert_cols || quote_ident(col.column_name);
    if col.data_type in ('text', 'character varying') then
      insert_vals := insert_vals || quote_literal('');
    elsif col.data_type = 'boolean' then
      insert_vals := insert_vals || 'false';
    elsif col.data_type = 'jsonb' then
      insert_vals := insert_vals || '''{}''::jsonb';
    elsif col.data_type in ('integer', 'bigint', 'smallint') then
      insert_vals := insert_vals || '0';
    elsif col.data_type like 'timestamp%' then
      insert_vals := insert_vals || 'now()';
    elsif col.data_type = 'uuid' then
      insert_vals := insert_vals || quote_literal('00000000-0000-0000-0000-000000000000') || '::uuid';
    else
      raise exception 'cannot default auth.users.% of type %', col.column_name, col.data_type;
    end if;
  end loop;

  execute format(
    'insert into auth.users (%s) values (%s)',
    array_to_string(insert_cols, ', '),
    array_to_string(insert_vals, ', ')
  );
  return user_id;
end;
$$;


select plan(208);

do $$
declare
  user_a uuid;
  user_b uuid;
begin
  user_a := tests.create_supabase_user('studio_a', 'studio-a@viastela.test');
  user_b := tests.create_supabase_user('studio_b', 'studio-b@viastela.test');
  perform set_config('tests.user_a', user_a::text, true);
  perform set_config('tests.user_b', user_b::text, true);
end $$;

-- Schema: RLS, grants, triggers
select ok(
  (select relrowsecurity from pg_class where oid = 'public.ledger_transactions'::regclass),
  'RLS is enabled on ledger_transactions'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.ledger_settings'::regclass),
  'RLS is enabled on ledger_settings'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.time_blocks'::regclass),
  'RLS is enabled on time_blocks'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.mastery_goals'::regclass),
  'RLS is enabled on mastery_goals'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.life_milestones'::regclass),
  'RLS is enabled on life_milestones'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.okr_objectives'::regclass),
  'RLS is enabled on okr_objectives'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.habit_checkins'::regclass),
  'RLS is enabled on habit_checkins'
);
-- Existing suite checks relrowsecurity only, not FORCE. This migration also does not FORCE.
select is(
  coalesce((
    select string_agg(c.relname, ',' order by c.relname)
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in (
        'ledger_transactions', 'ledger_settings', 'time_blocks',
        'mastery_goals', 'life_milestones', 'okr_objectives', 'habit_checkins'
      )
      and c.relforcerowsecurity
  ), ''),
  '',
  'studio cloud sync tables do not FORCE RLS (same as the rest of public)'
);
select ok(
  has_table_privilege('authenticated', 'public.ledger_transactions', 'SELECT')
  and has_table_privilege('authenticated', 'public.ledger_transactions', 'INSERT')
  and has_table_privilege('authenticated', 'public.ledger_transactions', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.ledger_transactions', 'DELETE')
  and not has_table_privilege('authenticated', 'public.ledger_transactions', 'TRUNCATE')
  and not has_table_privilege('authenticated', 'public.ledger_transactions', 'REFERENCES')
  and not has_table_privilege('authenticated', 'public.ledger_transactions', 'TRIGGER'),
  'ledger_transactions grants authenticated only select, insert, and update'
);
select ok(
  not has_table_privilege('anon', 'public.ledger_transactions', 'SELECT')
  and not has_table_privilege('anon', 'public.ledger_transactions', 'INSERT')
  and not has_table_privilege('anon', 'public.ledger_transactions', 'UPDATE')
  and not has_table_privilege('anon', 'public.ledger_transactions', 'DELETE'),
  'anon has no privileges on ledger_transactions'
);
select ok(
  has_table_privilege('authenticated', 'public.ledger_settings', 'SELECT')
  and has_table_privilege('authenticated', 'public.ledger_settings', 'INSERT')
  and has_table_privilege('authenticated', 'public.ledger_settings', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.ledger_settings', 'DELETE')
  and not has_table_privilege('authenticated', 'public.ledger_settings', 'TRUNCATE')
  and not has_table_privilege('authenticated', 'public.ledger_settings', 'REFERENCES')
  and not has_table_privilege('authenticated', 'public.ledger_settings', 'TRIGGER'),
  'ledger_settings grants authenticated only select, insert, and update'
);
select ok(
  not has_table_privilege('anon', 'public.ledger_settings', 'SELECT')
  and not has_table_privilege('anon', 'public.ledger_settings', 'INSERT')
  and not has_table_privilege('anon', 'public.ledger_settings', 'UPDATE')
  and not has_table_privilege('anon', 'public.ledger_settings', 'DELETE'),
  'anon has no privileges on ledger_settings'
);
select ok(
  has_table_privilege('authenticated', 'public.time_blocks', 'SELECT')
  and has_table_privilege('authenticated', 'public.time_blocks', 'INSERT')
  and has_table_privilege('authenticated', 'public.time_blocks', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.time_blocks', 'DELETE')
  and not has_table_privilege('authenticated', 'public.time_blocks', 'TRUNCATE')
  and not has_table_privilege('authenticated', 'public.time_blocks', 'REFERENCES')
  and not has_table_privilege('authenticated', 'public.time_blocks', 'TRIGGER'),
  'time_blocks grants authenticated only select, insert, and update'
);
select ok(
  not has_table_privilege('anon', 'public.time_blocks', 'SELECT')
  and not has_table_privilege('anon', 'public.time_blocks', 'INSERT')
  and not has_table_privilege('anon', 'public.time_blocks', 'UPDATE')
  and not has_table_privilege('anon', 'public.time_blocks', 'DELETE'),
  'anon has no privileges on time_blocks'
);
select ok(
  has_table_privilege('authenticated', 'public.mastery_goals', 'SELECT')
  and has_table_privilege('authenticated', 'public.mastery_goals', 'INSERT')
  and has_table_privilege('authenticated', 'public.mastery_goals', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.mastery_goals', 'DELETE')
  and not has_table_privilege('authenticated', 'public.mastery_goals', 'TRUNCATE')
  and not has_table_privilege('authenticated', 'public.mastery_goals', 'REFERENCES')
  and not has_table_privilege('authenticated', 'public.mastery_goals', 'TRIGGER'),
  'mastery_goals grants authenticated only select, insert, and update'
);
select ok(
  not has_table_privilege('anon', 'public.mastery_goals', 'SELECT')
  and not has_table_privilege('anon', 'public.mastery_goals', 'INSERT')
  and not has_table_privilege('anon', 'public.mastery_goals', 'UPDATE')
  and not has_table_privilege('anon', 'public.mastery_goals', 'DELETE'),
  'anon has no privileges on mastery_goals'
);
select ok(
  has_table_privilege('authenticated', 'public.life_milestones', 'SELECT')
  and has_table_privilege('authenticated', 'public.life_milestones', 'INSERT')
  and has_table_privilege('authenticated', 'public.life_milestones', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.life_milestones', 'DELETE')
  and not has_table_privilege('authenticated', 'public.life_milestones', 'TRUNCATE')
  and not has_table_privilege('authenticated', 'public.life_milestones', 'REFERENCES')
  and not has_table_privilege('authenticated', 'public.life_milestones', 'TRIGGER'),
  'life_milestones grants authenticated only select, insert, and update'
);
select ok(
  not has_table_privilege('anon', 'public.life_milestones', 'SELECT')
  and not has_table_privilege('anon', 'public.life_milestones', 'INSERT')
  and not has_table_privilege('anon', 'public.life_milestones', 'UPDATE')
  and not has_table_privilege('anon', 'public.life_milestones', 'DELETE'),
  'anon has no privileges on life_milestones'
);
select ok(
  has_table_privilege('authenticated', 'public.okr_objectives', 'SELECT')
  and has_table_privilege('authenticated', 'public.okr_objectives', 'INSERT')
  and has_table_privilege('authenticated', 'public.okr_objectives', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.okr_objectives', 'DELETE')
  and not has_table_privilege('authenticated', 'public.okr_objectives', 'TRUNCATE')
  and not has_table_privilege('authenticated', 'public.okr_objectives', 'REFERENCES')
  and not has_table_privilege('authenticated', 'public.okr_objectives', 'TRIGGER'),
  'okr_objectives grants authenticated only select, insert, and update'
);
select ok(
  not has_table_privilege('anon', 'public.okr_objectives', 'SELECT')
  and not has_table_privilege('anon', 'public.okr_objectives', 'INSERT')
  and not has_table_privilege('anon', 'public.okr_objectives', 'UPDATE')
  and not has_table_privilege('anon', 'public.okr_objectives', 'DELETE'),
  'anon has no privileges on okr_objectives'
);
select ok(
  has_table_privilege('authenticated', 'public.habit_checkins', 'SELECT')
  and has_table_privilege('authenticated', 'public.habit_checkins', 'INSERT')
  and has_table_privilege('authenticated', 'public.habit_checkins', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.habit_checkins', 'DELETE')
  and not has_table_privilege('authenticated', 'public.habit_checkins', 'TRUNCATE')
  and not has_table_privilege('authenticated', 'public.habit_checkins', 'REFERENCES')
  and not has_table_privilege('authenticated', 'public.habit_checkins', 'TRIGGER'),
  'habit_checkins grants authenticated only select, insert, and update'
);
select ok(
  not has_table_privilege('anon', 'public.habit_checkins', 'SELECT')
  and not has_table_privilege('anon', 'public.habit_checkins', 'INSERT')
  and not has_table_privilege('anon', 'public.habit_checkins', 'UPDATE')
  and not has_table_privilege('anon', 'public.habit_checkins', 'DELETE'),
  'anon has no privileges on habit_checkins'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'ledger_transactions'
      and not t.tgisinternal
      and p.proname = 'assign_auth_user_id'
  ),
  'ledger_transactions has assign_auth_user_id'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'ledger_transactions'
      and not t.tgisinternal
      and p.proname = 'touch_updated_at'
  ),
  'ledger_transactions has touch_updated_at'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'ledger_settings'
      and not t.tgisinternal
      and p.proname = 'assign_auth_user_id'
  ),
  'ledger_settings has assign_auth_user_id'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'ledger_settings'
      and not t.tgisinternal
      and p.proname = 'touch_updated_at'
  ),
  'ledger_settings has touch_updated_at'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'time_blocks'
      and not t.tgisinternal
      and p.proname = 'assign_auth_user_id'
  ),
  'time_blocks has assign_auth_user_id'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'time_blocks'
      and not t.tgisinternal
      and p.proname = 'touch_updated_at'
  ),
  'time_blocks has touch_updated_at'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'mastery_goals'
      and not t.tgisinternal
      and p.proname = 'assign_auth_user_id'
  ),
  'mastery_goals has assign_auth_user_id'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'mastery_goals'
      and not t.tgisinternal
      and p.proname = 'touch_updated_at'
  ),
  'mastery_goals has touch_updated_at'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'life_milestones'
      and not t.tgisinternal
      and p.proname = 'assign_auth_user_id'
  ),
  'life_milestones has assign_auth_user_id'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'life_milestones'
      and not t.tgisinternal
      and p.proname = 'touch_updated_at'
  ),
  'life_milestones has touch_updated_at'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'okr_objectives'
      and not t.tgisinternal
      and p.proname = 'assign_auth_user_id'
  ),
  'okr_objectives has assign_auth_user_id'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'okr_objectives'
      and not t.tgisinternal
      and p.proname = 'touch_updated_at'
  ),
  'okr_objectives has touch_updated_at'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'habit_checkins'
      and not t.tgisinternal
      and p.proname = 'assign_auth_user_id'
  ),
  'habit_checkins has assign_auth_user_id'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'habit_checkins'
      and not t.tgisinternal
      and p.proname = 'touch_updated_at'
  ),
  'habit_checkins has touch_updated_at'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'ledger_transactions'
      and not t.tgisinternal
      and p.proname = 'forbid_update_deleted'
  ),
  'ledger_transactions has forbid_update_deleted'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'time_blocks'
      and not t.tgisinternal
      and p.proname = 'forbid_update_deleted'
  ),
  'time_blocks has forbid_update_deleted'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'mastery_goals'
      and not t.tgisinternal
      and p.proname = 'forbid_update_deleted'
  ),
  'mastery_goals has forbid_update_deleted'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'life_milestones'
      and not t.tgisinternal
      and p.proname = 'forbid_update_deleted'
  ),
  'life_milestones has forbid_update_deleted'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'okr_objectives'
      and not t.tgisinternal
      and p.proname = 'forbid_update_deleted'
  ),
  'okr_objectives has forbid_update_deleted'
);
select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'habit_checkins'
      and not t.tgisinternal
      and p.proname = 'forbid_update_deleted'
  ),
  'habit_checkins has forbid_update_deleted'
);
select ok(
  not exists(
    select 1
    from pg_attribute a
    where a.attrelid = 'public.ledger_settings'::regclass
      and a.attname = 'deleted_at'
      and not a.attisdropped
  ),
  'ledger_settings has no deleted_at (no soft delete)'
);
select ok(
  not exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and c.relname = 'ledger_settings'
      and not t.tgisinternal
      and p.proname = 'forbid_update_deleted'
  ),
  'ledger_settings has no forbid_update_deleted trigger'
);

-- Authenticated user A
select is(
  set_config(
    'request.jwt.claims',
    json_build_object('sub', current_setting('tests.user_a'), 'role', 'authenticated')::text,
    true
  ),
  json_build_object('sub', current_setting('tests.user_a'), 'role', 'authenticated')::text,
  'jwt claims identify user A'
);
select is(
  set_config('request.jwt.claim.sub', current_setting('tests.user_a'), true),
  current_setting('tests.user_a'),
  'jwt sub is user A'
);
set local role authenticated;

select is(auth.uid()::text, current_setting('tests.user_a'), 'auth.uid() is user A');

select lives_ok(
  $$
    insert into public.ledger_transactions (
      user_id, id, kind, amount_cny, category_id, account_id, note, local_day, owner
    ) values (
      current_setting('tests.user_b')::uuid,
      'tx-a-coffee',
      'expense',
      18.50,
      'dining',
      'cash',
      '测试咖啡',
      date '2026-10-29',
      'me'
    )
  $$,
  'user A can insert ledger_transactions even when user_id is set to user B'
);
select is(
  (select user_id::text from public.ledger_transactions where id = 'tx-a-coffee'),
  current_setting('tests.user_a'),
  'assign_auth_user_id stores user A on ledger_transactions, not the submitted user B'
);
select is(
  (select count(*) from public.ledger_transactions),
  1::bigint,
  'user A can read their own ledger_transactions'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.ledger_transactions set note = '已改备注' where id = 'tx-a-coffee';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can update their own ledger_transactions'
);
select throws_ok(
  $$delete from public.ledger_transactions where id = 'tx-a-coffee'$$,
  '42501',
  NULL::text,
  'authenticated hard delete of ledger_transactions is rejected'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.ledger_transactions set user_id = current_setting('tests.user_b')::uuid where id = 'tx-a-coffee';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can issue an update that tries to set ledger_transactions.user_id to user B'
);
select is(
  (select user_id::text from public.ledger_transactions where id = 'tx-a-coffee'),
  current_setting('tests.user_a'),
  'update of ledger_transactions keeps the original user_id'
);
select lives_ok(
  $$
    insert into public.ledger_settings (user_id, monthly_budget_cny, currency_symbol)
    values (current_setting('tests.user_b')::uuid, 2800, '¥')
  $$,
  'user A can insert ledger_settings even when user_id is set to user B'
);
select is(
  (select user_id::text from public.ledger_settings where true),
  current_setting('tests.user_a'),
  'assign_auth_user_id stores user A on ledger_settings, not the submitted user B'
);
select is(
  (select count(*) from public.ledger_settings),
  1::bigint,
  'user A can read their own ledger_settings'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.ledger_settings set monthly_budget_cny = 3200;
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can update their own ledger_settings'
);
select throws_ok(
  $$delete from public.ledger_settings$$,
  '42501',
  NULL::text,
  'authenticated hard delete of ledger_settings is rejected'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.ledger_settings set user_id = current_setting('tests.user_b')::uuid;
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can issue an update that tries to set ledger_settings.user_id to user B'
);
select is(
  (select user_id::text from public.ledger_settings where true),
  current_setting('tests.user_a'),
  'update of ledger_settings keeps the original user_id'
);
select lives_ok(
  $$
    insert into public.time_blocks (
      user_id, id, local_day, start_minute, end_minute, duration_minutes, category, title, note
    ) values (
      current_setting('tests.user_b')::uuid,
      'block-a-english',
      date '2026-10-29',
      480,
      540,
      60,
      'study',
      '英语听力练习',
      '晨间听力'
    )
  $$,
  'user A can insert time_blocks even when user_id is set to user B'
);
select is(
  (select user_id::text from public.time_blocks where id = 'block-a-english'),
  current_setting('tests.user_a'),
  'assign_auth_user_id stores user A on time_blocks, not the submitted user B'
);
select is(
  (select count(*) from public.time_blocks),
  1::bigint,
  'user A can read their own time_blocks'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.time_blocks set note = '已改备注' where id = 'block-a-english';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can update their own time_blocks'
);
select throws_ok(
  $$delete from public.time_blocks where id = 'block-a-english'$$,
  '42501',
  NULL::text,
  'authenticated hard delete of time_blocks is rejected'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.time_blocks set user_id = current_setting('tests.user_b')::uuid where id = 'block-a-english';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can issue an update that tries to set time_blocks.user_id to user B'
);
select is(
  (select user_id::text from public.time_blocks where id = 'block-a-english'),
  current_setting('tests.user_a'),
  'update of time_blocks keeps the original user_id'
);
select lives_ok(
  $$
    insert into public.mastery_goals (
      user_id, id, title, category, target_hours, daily_target_minutes, prior_hours
    ) values (
      current_setting('tests.user_b')::uuid,
      'goal-a-guitar',
      '吉他基础练习',
      'life',
      100,
      30,
      0
    )
  $$,
  'user A can insert mastery_goals even when user_id is set to user B'
);
select is(
  (select user_id::text from public.mastery_goals where id = 'goal-a-guitar'),
  current_setting('tests.user_a'),
  'assign_auth_user_id stores user A on mastery_goals, not the submitted user B'
);
select is(
  (select count(*) from public.mastery_goals),
  1::bigint,
  'user A can read their own mastery_goals'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.mastery_goals set daily_target_minutes = 45 where id = 'goal-a-guitar';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can update their own mastery_goals'
);
select throws_ok(
  $$delete from public.mastery_goals where id = 'goal-a-guitar'$$,
  '42501',
  NULL::text,
  'authenticated hard delete of mastery_goals is rejected'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.mastery_goals set user_id = current_setting('tests.user_b')::uuid where id = 'goal-a-guitar';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can issue an update that tries to set mastery_goals.user_id to user B'
);
select is(
  (select user_id::text from public.mastery_goals where id = 'goal-a-guitar'),
  current_setting('tests.user_a'),
  'update of mastery_goals keeps the original user_id'
);
select lives_ok(
  $$
    insert into public.life_milestones (
      user_id, id, title, target_date, category, recurring_annual, prep_note
    ) values (
      current_setting('tests.user_b')::uuid,
      'ms-a-checkup',
      '年度体检',
      date '2027-03-15',
      'life',
      true,
      '提前预约'
    )
  $$,
  'user A can insert life_milestones even when user_id is set to user B'
);
select is(
  (select user_id::text from public.life_milestones where id = 'ms-a-checkup'),
  current_setting('tests.user_a'),
  'assign_auth_user_id stores user A on life_milestones, not the submitted user B'
);
select is(
  (select count(*) from public.life_milestones),
  1::bigint,
  'user A can read their own life_milestones'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.life_milestones set prep_note = '已改备注' where id = 'ms-a-checkup';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can update their own life_milestones'
);
select throws_ok(
  $$delete from public.life_milestones where id = 'ms-a-checkup'$$,
  '42501',
  NULL::text,
  'authenticated hard delete of life_milestones is rejected'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.life_milestones set user_id = current_setting('tests.user_b')::uuid where id = 'ms-a-checkup';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can issue an update that tries to set life_milestones.user_id to user B'
);
select is(
  (select user_id::text from public.life_milestones where id = 'ms-a-checkup'),
  current_setting('tests.user_a'),
  'update of life_milestones keeps the original user_id'
);
select lives_ok(
  $$
    insert into public.okr_objectives (
      user_id, id, period, title, category, confidence, key_results
    ) values (
      current_setting('tests.user_b')::uuid,
      'okr-a-strength',
      '2026-Q4',
      '每周完成三次力量训练',
      'health',
      7,
      '[]'::jsonb
    )
  $$,
  'user A can insert okr_objectives even when user_id is set to user B'
);
select is(
  (select user_id::text from public.okr_objectives where id = 'okr-a-strength'),
  current_setting('tests.user_a'),
  'assign_auth_user_id stores user A on okr_objectives, not the submitted user B'
);
select is(
  (select count(*) from public.okr_objectives),
  1::bigint,
  'user A can read their own okr_objectives'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.okr_objectives set confidence = 8 where id = 'okr-a-strength';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can update their own okr_objectives'
);
select throws_ok(
  $$delete from public.okr_objectives where id = 'okr-a-strength'$$,
  '42501',
  NULL::text,
  'authenticated hard delete of okr_objectives is rejected'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.okr_objectives set user_id = current_setting('tests.user_b')::uuid where id = 'okr-a-strength';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can issue an update that tries to set okr_objectives.user_id to user B'
);
select is(
  (select user_id::text from public.okr_objectives where id = 'okr-a-strength'),
  current_setting('tests.user_a'),
  'update of okr_objectives keeps the original user_id'
);
select lives_ok(
  $$
    insert into public.habit_checkins (
      user_id, id, title, category, weekly_target_days, completed_days
    ) values (
      current_setting('tests.user_b')::uuid,
      'habit-a-water',
      '喝水打卡',
      'health',
      7,
      '{}'::text[]
    )
  $$,
  'user A can insert habit_checkins even when user_id is set to user B'
);
select is(
  (select user_id::text from public.habit_checkins where id = 'habit-a-water'),
  current_setting('tests.user_a'),
  'assign_auth_user_id stores user A on habit_checkins, not the submitted user B'
);
select is(
  (select count(*) from public.habit_checkins),
  1::bigint,
  'user A can read their own habit_checkins'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.habit_checkins set weekly_target_days = 5 where id = 'habit-a-water';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can update their own habit_checkins'
);
select throws_ok(
  $$delete from public.habit_checkins where id = 'habit-a-water'$$,
  '42501',
  NULL::text,
  'authenticated hard delete of habit_checkins is rejected'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.habit_checkins set user_id = current_setting('tests.user_b')::uuid where id = 'habit-a-water';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can issue an update that tries to set habit_checkins.user_id to user B'
);
select is(
  (select user_id::text from public.habit_checkins where id = 'habit-a-water'),
  current_setting('tests.user_a'),
  'update of habit_checkins keeps the original user_id'
);

reset role;

select is(
  set_config(
    'request.jwt.claims',
    json_build_object('sub', current_setting('tests.user_b'), 'role', 'authenticated')::text,
    true
  ),
  json_build_object('sub', current_setting('tests.user_b'), 'role', 'authenticated')::text,
  'jwt claims identify user B'
);
select is(
  set_config('request.jwt.claim.sub', current_setting('tests.user_b'), true),
  current_setting('tests.user_b'),
  'jwt sub is user B'
);
set local role authenticated;

select is(auth.uid()::text, current_setting('tests.user_b'), 'auth.uid() is user B');

select is(
  (select count(*) from public.ledger_transactions),
  0::bigint,
  'user B cannot read user A ledger_transactions'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.ledger_transactions set note = '已改备注' where id = 'tx-a-coffee';
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot update user A ledger_transactions'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.ledger_transactions set deleted_at = now() where id = 'tx-a-coffee';
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot soft-delete user A ledger_transactions'
);
select throws_ok(
  $$delete from public.ledger_transactions where id = 'tx-a-coffee'$$,
  '42501',
  NULL::text,
  'user B hard delete of ledger_transactions is rejected'
);
select is(
  (select count(*) from public.ledger_settings),
  0::bigint,
  'user B cannot read user A ledger_settings'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.ledger_settings set monthly_budget_cny = 3200;
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot update user A ledger_settings'
);
select throws_ok(
  $$delete from public.ledger_settings$$,
  '42501',
  NULL::text,
  'user B hard delete of ledger_settings is rejected'
);
select is(
  (select count(*) from public.time_blocks),
  0::bigint,
  'user B cannot read user A time_blocks'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.time_blocks set note = '已改备注' where id = 'block-a-english';
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot update user A time_blocks'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.time_blocks set deleted_at = now() where id = 'block-a-english';
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot soft-delete user A time_blocks'
);
select throws_ok(
  $$delete from public.time_blocks where id = 'block-a-english'$$,
  '42501',
  NULL::text,
  'user B hard delete of time_blocks is rejected'
);
select is(
  (select count(*) from public.mastery_goals),
  0::bigint,
  'user B cannot read user A mastery_goals'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.mastery_goals set daily_target_minutes = 45 where id = 'goal-a-guitar';
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot update user A mastery_goals'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.mastery_goals set deleted_at = now() where id = 'goal-a-guitar';
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot soft-delete user A mastery_goals'
);
select throws_ok(
  $$delete from public.mastery_goals where id = 'goal-a-guitar'$$,
  '42501',
  NULL::text,
  'user B hard delete of mastery_goals is rejected'
);
select is(
  (select count(*) from public.life_milestones),
  0::bigint,
  'user B cannot read user A life_milestones'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.life_milestones set prep_note = '已改备注' where id = 'ms-a-checkup';
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot update user A life_milestones'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.life_milestones set deleted_at = now() where id = 'ms-a-checkup';
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot soft-delete user A life_milestones'
);
select throws_ok(
  $$delete from public.life_milestones where id = 'ms-a-checkup'$$,
  '42501',
  NULL::text,
  'user B hard delete of life_milestones is rejected'
);
select is(
  (select count(*) from public.okr_objectives),
  0::bigint,
  'user B cannot read user A okr_objectives'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.okr_objectives set confidence = 8 where id = 'okr-a-strength';
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot update user A okr_objectives'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.okr_objectives set deleted_at = now() where id = 'okr-a-strength';
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot soft-delete user A okr_objectives'
);
select throws_ok(
  $$delete from public.okr_objectives where id = 'okr-a-strength'$$,
  '42501',
  NULL::text,
  'user B hard delete of okr_objectives is rejected'
);
select is(
  (select count(*) from public.habit_checkins),
  0::bigint,
  'user B cannot read user A habit_checkins'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.habit_checkins set weekly_target_days = 5 where id = 'habit-a-water';
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot update user A habit_checkins'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.habit_checkins set deleted_at = now() where id = 'habit-a-water';
      get diagnostics affected = row_count;
      if affected is distinct from 0 then
        raise exception 'updated % rows, expected 0', affected;
      end if;
    end
    $body$;
  $$,
  'user B cannot soft-delete user A habit_checkins'
);
select throws_ok(
  $$delete from public.habit_checkins where id = 'habit-a-water'$$,
  '42501',
  NULL::text,
  'user B hard delete of habit_checkins is rejected'
);

reset role;
select is(set_config('request.jwt.claims', '', true), '', 'postgres jwt claims are cleared');
select is(set_config('request.jwt.claim.sub', '', true), '', 'postgres jwt sub is cleared');
set local role postgres;
select is(current_user, 'postgres', 'the unauthenticated write runs as postgres');
select ok(auth.uid() is null, 'auth.uid() is null without a jwt');

select throws_ok(
  $$
    insert into public.ledger_transactions (
      user_id, id, kind, amount_cny, category_id, account_id, note, local_day, owner
    ) values (
      current_setting('tests.user_a')::uuid,
      'tx-a-coffee',
      'expense',
      18.50,
      'dining',
      'cash',
      '测试咖啡',
      date '2026-10-29',
      'me'
    )
  $$,
  '42501',
  'not authenticated',
  'insert into ledger_transactions without auth.uid() is rejected'
);
select throws_ok(
  $$
    insert into public.ledger_settings (user_id, monthly_budget_cny, currency_symbol)
    values (current_setting('tests.user_a')::uuid, 2800, '¥')
  $$,
  '42501',
  'not authenticated',
  'insert into ledger_settings without auth.uid() is rejected'
);
select throws_ok(
  $$
    insert into public.time_blocks (
      user_id, id, local_day, start_minute, end_minute, duration_minutes, category, title, note
    ) values (
      current_setting('tests.user_a')::uuid,
      'block-a-english',
      date '2026-10-29',
      480,
      540,
      60,
      'study',
      '英语听力练习',
      '晨间听力'
    )
  $$,
  '42501',
  'not authenticated',
  'insert into time_blocks without auth.uid() is rejected'
);
select throws_ok(
  $$
    insert into public.mastery_goals (
      user_id, id, title, category, target_hours, daily_target_minutes, prior_hours
    ) values (
      current_setting('tests.user_a')::uuid,
      'goal-a-guitar',
      '吉他基础练习',
      'life',
      100,
      30,
      0
    )
  $$,
  '42501',
  'not authenticated',
  'insert into mastery_goals without auth.uid() is rejected'
);
select throws_ok(
  $$
    insert into public.life_milestones (
      user_id, id, title, target_date, category, recurring_annual, prep_note
    ) values (
      current_setting('tests.user_a')::uuid,
      'ms-a-checkup',
      '年度体检',
      date '2027-03-15',
      'life',
      true,
      '提前预约'
    )
  $$,
  '42501',
  'not authenticated',
  'insert into life_milestones without auth.uid() is rejected'
);
select throws_ok(
  $$
    insert into public.okr_objectives (
      user_id, id, period, title, category, confidence, key_results
    ) values (
      current_setting('tests.user_a')::uuid,
      'okr-a-strength',
      '2026-Q4',
      '每周完成三次力量训练',
      'health',
      7,
      '[]'::jsonb
    )
  $$,
  '42501',
  'not authenticated',
  'insert into okr_objectives without auth.uid() is rejected'
);
select throws_ok(
  $$
    insert into public.habit_checkins (
      user_id, id, title, category, weekly_target_days, completed_days
    ) values (
      current_setting('tests.user_a')::uuid,
      'habit-a-water',
      '喝水打卡',
      'health',
      7,
      '{}'::text[]
    )
  $$,
  '42501',
  'not authenticated',
  'insert into habit_checkins without auth.uid() is rejected'
);
select lives_ok(
  $$
    update public.ledger_transactions set user_id = current_setting('tests.user_b')::uuid where id = 'tx-a-coffee'
  $$,
  'postgres with no jwt can update live ledger_transactions without 42501'
);
select is(
  (select user_id::text from public.ledger_transactions where id = 'tx-a-coffee'),
  current_setting('tests.user_a'),
  'postgres update of ledger_transactions keeps the original user_id'
);
select lives_ok(
  $$
    update public.ledger_settings set user_id = current_setting('tests.user_b')::uuid
  $$,
  'postgres with no jwt can update live ledger_settings without 42501'
);
select is(
  (select user_id::text from public.ledger_settings where true),
  current_setting('tests.user_a'),
  'postgres update of ledger_settings keeps the original user_id'
);
select lives_ok(
  $$
    update public.time_blocks set user_id = current_setting('tests.user_b')::uuid where id = 'block-a-english'
  $$,
  'postgres with no jwt can update live time_blocks without 42501'
);
select is(
  (select user_id::text from public.time_blocks where id = 'block-a-english'),
  current_setting('tests.user_a'),
  'postgres update of time_blocks keeps the original user_id'
);
select lives_ok(
  $$
    update public.mastery_goals set user_id = current_setting('tests.user_b')::uuid where id = 'goal-a-guitar'
  $$,
  'postgres with no jwt can update live mastery_goals without 42501'
);
select is(
  (select user_id::text from public.mastery_goals where id = 'goal-a-guitar'),
  current_setting('tests.user_a'),
  'postgres update of mastery_goals keeps the original user_id'
);
select lives_ok(
  $$
    update public.life_milestones set user_id = current_setting('tests.user_b')::uuid where id = 'ms-a-checkup'
  $$,
  'postgres with no jwt can update live life_milestones without 42501'
);
select is(
  (select user_id::text from public.life_milestones where id = 'ms-a-checkup'),
  current_setting('tests.user_a'),
  'postgres update of life_milestones keeps the original user_id'
);
select lives_ok(
  $$
    update public.okr_objectives set user_id = current_setting('tests.user_b')::uuid where id = 'okr-a-strength'
  $$,
  'postgres with no jwt can update live okr_objectives without 42501'
);
select is(
  (select user_id::text from public.okr_objectives where id = 'okr-a-strength'),
  current_setting('tests.user_a'),
  'postgres update of okr_objectives keeps the original user_id'
);
select lives_ok(
  $$
    update public.habit_checkins set user_id = current_setting('tests.user_b')::uuid where id = 'habit-a-water'
  $$,
  'postgres with no jwt can update live habit_checkins without 42501'
);
select is(
  (select user_id::text from public.habit_checkins where id = 'habit-a-water'),
  current_setting('tests.user_a'),
  'postgres update of habit_checkins keeps the original user_id'
);

reset role;
select is(
  set_config(
    'request.jwt.claims',
    json_build_object('sub', current_setting('tests.user_a'), 'role', 'authenticated')::text,
    true
  ),
  json_build_object('sub', current_setting('tests.user_a'), 'role', 'authenticated')::text,
  'jwt claims identify user A for soft-delete'
);
select is(
  set_config('request.jwt.claim.sub', current_setting('tests.user_a'), true),
  current_setting('tests.user_a'),
  'jwt sub is user A for soft-delete'
);
set local role authenticated;
select is(auth.uid()::text, current_setting('tests.user_a'), 'auth.uid() is user A for soft-delete');

select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.ledger_transactions set deleted_at = now() where id = 'tx-a-coffee';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can soft-delete their own ledger_transactions'
);
select is(
  (select count(*) from public.ledger_transactions where id = 'tx-a-coffee' and deleted_at is not null),
  1::bigint,
  'user A can see their own soft-deleted ledger_transactions'
);
select throws_ok(
  $$update public.ledger_transactions set note = 'should fail' where id = 'tx-a-coffee'$$,
  'P0001',
  'record deleted',
  'update of a deleted ledger_transactions errors with record deleted'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.time_blocks set deleted_at = now() where id = 'block-a-english';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can soft-delete their own time_blocks'
);
select is(
  (select count(*) from public.time_blocks where id = 'block-a-english' and deleted_at is not null),
  1::bigint,
  'user A can see their own soft-deleted time_blocks'
);
select throws_ok(
  $$update public.time_blocks set note = 'should fail' where id = 'block-a-english'$$,
  'P0001',
  'record deleted',
  'update of a deleted time_blocks errors with record deleted'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.mastery_goals set deleted_at = now() where id = 'goal-a-guitar';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can soft-delete their own mastery_goals'
);
select is(
  (select count(*) from public.mastery_goals where id = 'goal-a-guitar' and deleted_at is not null),
  1::bigint,
  'user A can see their own soft-deleted mastery_goals'
);
select throws_ok(
  $$update public.mastery_goals set daily_target_minutes = 20 where id = 'goal-a-guitar'$$,
  'P0001',
  'record deleted',
  'update of a deleted mastery_goals errors with record deleted'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.life_milestones set deleted_at = now() where id = 'ms-a-checkup';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can soft-delete their own life_milestones'
);
select is(
  (select count(*) from public.life_milestones where id = 'ms-a-checkup' and deleted_at is not null),
  1::bigint,
  'user A can see their own soft-deleted life_milestones'
);
select throws_ok(
  $$update public.life_milestones set prep_note = 'should fail' where id = 'ms-a-checkup'$$,
  'P0001',
  'record deleted',
  'update of a deleted life_milestones errors with record deleted'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.okr_objectives set deleted_at = now() where id = 'okr-a-strength';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can soft-delete their own okr_objectives'
);
select is(
  (select count(*) from public.okr_objectives where id = 'okr-a-strength' and deleted_at is not null),
  1::bigint,
  'user A can see their own soft-deleted okr_objectives'
);
select throws_ok(
  $$update public.okr_objectives set confidence = 3 where id = 'okr-a-strength'$$,
  'P0001',
  'record deleted',
  'update of a deleted okr_objectives errors with record deleted'
);
select lives_ok(
  $$
    do $body$
    declare
      affected integer;
    begin
      update public.habit_checkins set deleted_at = now() where id = 'habit-a-water';
      get diagnostics affected = row_count;
      if affected is distinct from 1 then
        raise exception 'updated % rows, expected 1', affected;
      end if;
    end
    $body$;
  $$,
  'user A can soft-delete their own habit_checkins'
);
select is(
  (select count(*) from public.habit_checkins where id = 'habit-a-water' and deleted_at is not null),
  1::bigint,
  'user A can see their own soft-deleted habit_checkins'
);
select throws_ok(
  $$update public.habit_checkins set weekly_target_days = 3 where id = 'habit-a-water'$$,
  'P0001',
  'record deleted',
  'update of a deleted habit_checkins errors with record deleted'
);

reset role;
select is(set_config('request.jwt.claims', '', true), '', 'anon jwt claims are cleared');
select is(set_config('request.jwt.claim.sub', '', true), '', 'anon jwt sub is cleared');
set local role anon;

select throws_ok(
  $$select count(*) from public.ledger_transactions$$,
  '42501',
  NULL::text,
  'anon cannot select ledger_transactions'
);
select throws_ok(
  $$
    insert into public.ledger_transactions (
      user_id, id, kind, amount_cny, category_id, account_id, note, local_day, owner
    ) values (
      current_setting('tests.user_b')::uuid,
      'tx-a-coffee',
      'expense',
      18.50,
      'dining',
      'cash',
      '测试咖啡',
      date '2026-10-29',
      'me'
    )
  $$,
  '42501',
  NULL::text,
  'anon cannot insert ledger_transactions'
);
select throws_ok(
  $$update public.ledger_transactions set note = '已改备注' where id = 'tx-a-coffee'$$,
  '42501',
  NULL::text,
  'anon cannot update ledger_transactions'
);
select throws_ok(
  $$delete from public.ledger_transactions where id = 'tx-a-coffee'$$,
  '42501',
  NULL::text,
  'anon cannot delete ledger_transactions'
);
select throws_ok(
  $$update public.ledger_transactions set deleted_at = now() where id = 'tx-a-coffee'$$,
  '42501',
  NULL::text,
  'anon cannot soft-delete ledger_transactions'
);
select throws_ok(
  $$select count(*) from public.ledger_settings$$,
  '42501',
  NULL::text,
  'anon cannot select ledger_settings'
);
select throws_ok(
  $$
    insert into public.ledger_settings (user_id, monthly_budget_cny, currency_symbol)
    values (current_setting('tests.user_b')::uuid, 2800, '¥')
  $$,
  '42501',
  NULL::text,
  'anon cannot insert ledger_settings'
);
select throws_ok(
  $$update public.ledger_settings set monthly_budget_cny = 3200$$,
  '42501',
  NULL::text,
  'anon cannot update ledger_settings'
);
select throws_ok(
  $$delete from public.ledger_settings$$,
  '42501',
  NULL::text,
  'anon cannot delete ledger_settings'
);
select throws_ok(
  $$select count(*) from public.time_blocks$$,
  '42501',
  NULL::text,
  'anon cannot select time_blocks'
);
select throws_ok(
  $$
    insert into public.time_blocks (
      user_id, id, local_day, start_minute, end_minute, duration_minutes, category, title, note
    ) values (
      current_setting('tests.user_b')::uuid,
      'block-a-english',
      date '2026-10-29',
      480,
      540,
      60,
      'study',
      '英语听力练习',
      '晨间听力'
    )
  $$,
  '42501',
  NULL::text,
  'anon cannot insert time_blocks'
);
select throws_ok(
  $$update public.time_blocks set note = '已改备注' where id = 'block-a-english'$$,
  '42501',
  NULL::text,
  'anon cannot update time_blocks'
);
select throws_ok(
  $$delete from public.time_blocks where id = 'block-a-english'$$,
  '42501',
  NULL::text,
  'anon cannot delete time_blocks'
);
select throws_ok(
  $$update public.time_blocks set deleted_at = now() where id = 'block-a-english'$$,
  '42501',
  NULL::text,
  'anon cannot soft-delete time_blocks'
);
select throws_ok(
  $$select count(*) from public.mastery_goals$$,
  '42501',
  NULL::text,
  'anon cannot select mastery_goals'
);
select throws_ok(
  $$
    insert into public.mastery_goals (
      user_id, id, title, category, target_hours, daily_target_minutes, prior_hours
    ) values (
      current_setting('tests.user_b')::uuid,
      'goal-a-guitar',
      '吉他基础练习',
      'life',
      100,
      30,
      0
    )
  $$,
  '42501',
  NULL::text,
  'anon cannot insert mastery_goals'
);
select throws_ok(
  $$update public.mastery_goals set daily_target_minutes = 45 where id = 'goal-a-guitar'$$,
  '42501',
  NULL::text,
  'anon cannot update mastery_goals'
);
select throws_ok(
  $$delete from public.mastery_goals where id = 'goal-a-guitar'$$,
  '42501',
  NULL::text,
  'anon cannot delete mastery_goals'
);
select throws_ok(
  $$update public.mastery_goals set deleted_at = now() where id = 'goal-a-guitar'$$,
  '42501',
  NULL::text,
  'anon cannot soft-delete mastery_goals'
);
select throws_ok(
  $$select count(*) from public.life_milestones$$,
  '42501',
  NULL::text,
  'anon cannot select life_milestones'
);
select throws_ok(
  $$
    insert into public.life_milestones (
      user_id, id, title, target_date, category, recurring_annual, prep_note
    ) values (
      current_setting('tests.user_b')::uuid,
      'ms-a-checkup',
      '年度体检',
      date '2027-03-15',
      'life',
      true,
      '提前预约'
    )
  $$,
  '42501',
  NULL::text,
  'anon cannot insert life_milestones'
);
select throws_ok(
  $$update public.life_milestones set prep_note = '已改备注' where id = 'ms-a-checkup'$$,
  '42501',
  NULL::text,
  'anon cannot update life_milestones'
);
select throws_ok(
  $$delete from public.life_milestones where id = 'ms-a-checkup'$$,
  '42501',
  NULL::text,
  'anon cannot delete life_milestones'
);
select throws_ok(
  $$update public.life_milestones set deleted_at = now() where id = 'ms-a-checkup'$$,
  '42501',
  NULL::text,
  'anon cannot soft-delete life_milestones'
);
select throws_ok(
  $$select count(*) from public.okr_objectives$$,
  '42501',
  NULL::text,
  'anon cannot select okr_objectives'
);
select throws_ok(
  $$
    insert into public.okr_objectives (
      user_id, id, period, title, category, confidence, key_results
    ) values (
      current_setting('tests.user_b')::uuid,
      'okr-a-strength',
      '2026-Q4',
      '每周完成三次力量训练',
      'health',
      7,
      '[]'::jsonb
    )
  $$,
  '42501',
  NULL::text,
  'anon cannot insert okr_objectives'
);
select throws_ok(
  $$update public.okr_objectives set confidence = 8 where id = 'okr-a-strength'$$,
  '42501',
  NULL::text,
  'anon cannot update okr_objectives'
);
select throws_ok(
  $$delete from public.okr_objectives where id = 'okr-a-strength'$$,
  '42501',
  NULL::text,
  'anon cannot delete okr_objectives'
);
select throws_ok(
  $$update public.okr_objectives set deleted_at = now() where id = 'okr-a-strength'$$,
  '42501',
  NULL::text,
  'anon cannot soft-delete okr_objectives'
);
select throws_ok(
  $$select count(*) from public.habit_checkins$$,
  '42501',
  NULL::text,
  'anon cannot select habit_checkins'
);
select throws_ok(
  $$
    insert into public.habit_checkins (
      user_id, id, title, category, weekly_target_days, completed_days
    ) values (
      current_setting('tests.user_b')::uuid,
      'habit-a-water',
      '喝水打卡',
      'health',
      7,
      '{}'::text[]
    )
  $$,
  '42501',
  NULL::text,
  'anon cannot insert habit_checkins'
);
select throws_ok(
  $$update public.habit_checkins set weekly_target_days = 5 where id = 'habit-a-water'$$,
  '42501',
  NULL::text,
  'anon cannot update habit_checkins'
);
select throws_ok(
  $$delete from public.habit_checkins where id = 'habit-a-water'$$,
  '42501',
  NULL::text,
  'anon cannot delete habit_checkins'
);
select throws_ok(
  $$update public.habit_checkins set deleted_at = now() where id = 'habit-a-water'$$,
  '42501',
  NULL::text,
  'anon cannot soft-delete habit_checkins'
);

select * from finish();
rollback;

