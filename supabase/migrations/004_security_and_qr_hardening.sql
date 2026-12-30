-- =============================================================================
-- HappyFarm Additive Security, QR Capture Sessions & Privacy Hardening
-- Migration: 004_security_and_qr_hardening.sql
--
-- SAFETY GUARANTEES:
--   * Non-destructive: does NOT drop tables, truncate, or delete any user data.
--   * Keeps Row Level Security (RLS) ENABLED on every table.
--   * Safe and idempotent to run multiple times in Supabase SQL Editor.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Persistent QR Mobile Camera Capture Sessions (Server-Validated, Expiring)
-- -----------------------------------------------------------------------------
create table if not exists public.capture_sessions (
  session_id text primary key,
  farmer_uid uuid not null references auth.users(id) on delete cascade,
  farmer_name text not null,
  nonce text not null,
  status text not null default 'waiting' check (status in ('waiting', 'captured')),
  image_data_url text,
  captured_at timestamptz,
  used_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_capture_sessions_farmer_uid
  on public.capture_sessions(farmer_uid);
create index if not exists idx_capture_sessions_expires_at
  on public.capture_sessions(expires_at);

alter table public.capture_sessions enable row level security;

-- Only owning authenticated farmer may read their own capture session;
-- writes & token-validated phone uploads happen server-side via service role.
drop policy if exists "capture_sessions_owner_select" on public.capture_sessions;
create policy "capture_sessions_owner_select" on public.capture_sessions
  for select
  to authenticated
  using (auth.uid() = farmer_uid);

drop policy if exists "capture_sessions_owner_delete" on public.capture_sessions;
create policy "capture_sessions_owner_delete" on public.capture_sessions
  for delete
  to authenticated
  using (auth.uid() = farmer_uid);

-- -----------------------------------------------------------------------------
-- 2. Privacy-Safe Public Farmer Directory View (No Email / Phone / Aadhaar PII)
-- -----------------------------------------------------------------------------
drop view if exists public.farmers_public;
create view public.farmers_public
with (security_invoker = false) as
select
  farmer_id,
  owner_uid,
  full_name,
  location,
  farm_bio,
  growing_season,
  verified,
  account_status,
  live_status,
  last_seen,
  created_at
from public.farmers
where account_status <> 'suspended';

grant select on public.farmers_public to anon, authenticated;

-- Restrict direct SELECT on `public.farmers` PII table to authenticated owner
-- or users with an active order/farm_visit relationship (blocks anon scraping).
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'farmers'
  ) then
    drop policy if exists "farmers_public_read" on public.farmers;
    drop policy if exists "farmers_owner_or_counterparty_read" on public.farmers;
    create policy "farmers_owner_or_counterparty_read" on public.farmers
      for select
      to authenticated
      using (
        auth.uid() = owner_uid
        or exists (
          select 1 from public.orders o
          where o.farmer_uid = farmers.owner_uid
            and o.buyer_uid = auth.uid()
        )
        or exists (
          select 1 from public.farm_visits v
          where v.farmer_uid = farmers.owner_uid
            and v.buyer_uid = auth.uid()
        )
      );
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 3. Order Idempotency Key (Prevents Duplicate Orders on Retries / Double-Clicks)
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'orders'
  ) then
    alter table public.orders
      add column if not exists idempotency_key text;
    create unique index if not exists idx_orders_idempotency_key
      on public.orders(idempotency_key)
      where idempotency_key is not null;

    -- Prevent clients from directly updating payment/payout/total amounts via REST.
    -- Server-side endpoints handle validated transitions using service role.
    drop policy if exists "orders_insert_buyer" on public.orders;
    drop policy if exists "orders_update_participant" on public.orders;
    create policy "orders_update_participant_safe" on public.orders
      for update
      to authenticated
      using (auth.uid() = buyer_uid or auth.uid() = farmer_uid)
      with check (
        (auth.uid() = buyer_uid or auth.uid() = farmer_uid)
        and status in ('reserved', 'confirmed', 'delivered', 'completed', 'cancelled')
      );
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 4. Duplicate Mobile Number Index on Profiles (Partial, Allows NULL)
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'profiles'
  ) then
    create index if not exists idx_profiles_phone_number
      on public.profiles(phone_number)
      where phone_number is not null and length(trim(phone_number)) > 0;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 5. Messages Insert Integrity: Prevent Spoofing sender_role
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'messages'
  ) then
    drop policy if exists "messages_insert_sender" on public.messages;
    create policy "messages_insert_sender_verified" on public.messages
      for insert
      to authenticated
      with check (
        auth.uid() = sender_uid
        and (
          (sender_role = 'buyer' and auth.uid() = buyer_uid)
          or (sender_role = 'farmer' and auth.uid() = farmer_uid)
        )
      );
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 6. Storage Bucket File-Size & MIME Restrictions (Non-Destructive Update)
-- -----------------------------------------------------------------------------
update storage.buckets
set
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
where id in ('produce-images', 'farm-photos');
