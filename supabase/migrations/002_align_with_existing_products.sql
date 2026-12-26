-- =============================================================================
-- HappyFarm Safe Schema Alignment Migration
-- Migration: 002_align_with_existing_products.sql
--
-- SAFETY GUARANTEES:
--   * Does NOT delete, drop, truncate, or overwrite existing `public.products`
--     or `public.listings` tables or records.
--   * Does NOT add a fake `listing_id` column to `public.products`.
--   * Uses `product_id uuid references public.products(id) on delete set null`
--     to match the ACTUAL `public.products.id (uuid)` primary key.
--   * Keeps Row Level Security (RLS) ENABLED on every table.
--   * Idempotent: safe to run multiple times in Supabase SQL Editor.
-- =============================================================================

create extension if not exists "pgcrypto";

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 1. Keep existing `public.products` and `public.listings` intact; enable RLS
-- -----------------------------------------------------------------------------
alter table if exists public.products enable row level security;
alter table if exists public.listings enable row level security;

drop policy if exists "products_public_select" on public.products;
create policy "products_public_select" on public.products
  for select using (status in ('active', 'sold_out') or auth.uid() = seller_id);

drop policy if exists "products_insert_owner" on public.products;
create policy "products_insert_owner" on public.products
  for insert with check (auth.uid() = seller_id);

drop policy if exists "products_update_owner" on public.products;
create policy "products_update_owner" on public.products
  for update using (auth.uid() = seller_id);

drop policy if exists "products_delete_owner" on public.products;
create policy "products_delete_owner" on public.products
  for delete using (auth.uid() = seller_id);

drop policy if exists "listings_public_select" on public.listings;
create policy "listings_public_select" on public.listings
  for select using (true);

-- OPTIONAL: Uncomment ONLY if you want a foreign-key link from `listings` -> `products`
-- alter table public.listings
--   add column if not exists product_id uuid references public.products(id) on delete set null;
-- create index if not exists idx_listings_product_id on public.listings(product_id);

-- -----------------------------------------------------------------------------
-- 2. PROFILES
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('farmer', 'buyer')),
  full_name text not null,
  email text not null,
  phone_number text,
  location text,
  feedback_call_opt_in boolean not null default true,
  preferred_language text not null default 'en-IN' check (preferred_language in ('en-IN', 'hi-IN', 'te-IN')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. FARMERS
-- -----------------------------------------------------------------------------
create table if not exists public.farmers (
  farmer_id text primary key,
  owner_uid uuid references auth.users(id) on delete set null,
  full_name text not null,
  email text not null,
  phone_number text not null,
  aadhaar_masked text not null check (aadhaar_masked ~ '^XXXX-XXXX-[0-9]{4}$'),
  aadhaar_hash text not null check (char_length(aadhaar_hash) = 64),
  location text not null,
  farm_bio text,
  growing_season text default 'Kharif & Rabi',
  verified boolean not null default true,
  account_status text not null default 'verified' check (account_status in ('verified', 'pending', 'suspended')),
  live_status text not null default 'Online Now',
  blurry_rejections integer not null default 0,
  last_seen timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_farmers_owner_uid on public.farmers(owner_uid);
create index if not exists idx_farmers_email on public.farmers(email);

drop trigger if exists trg_farmers_updated_at on public.farmers;
create trigger trg_farmers_updated_at
  before update on public.farmers
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. BUYERS
-- -----------------------------------------------------------------------------
create table if not exists public.buyers (
  buyer_id text primary key,
  owner_uid uuid references auth.users(id) on delete set null,
  full_name text not null,
  email text not null,
  phone_number text,
  feedback_call_opt_in boolean not null default true,
  preferred_language text not null default 'en-IN' check (preferred_language in ('en-IN', 'hi-IN', 'te-IN')),
  live_status text not null default 'Online Now',
  last_seen timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_buyers_owner_uid on public.buyers(owner_uid);
create index if not exists idx_buyers_email on public.buyers(email);

drop trigger if exists trg_buyers_updated_at on public.buyers;
create trigger trg_buyers_updated_at
  before update on public.buyers
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. ORDERS (Foreign key references ACTUAL public.products(id))
-- -----------------------------------------------------------------------------
create table if not exists public.orders (
  order_id text primary key,
  product_id uuid references public.products(id) on delete set null,
  crop_name text not null,
  image_url text,
  buyer_uid uuid references auth.users(id) on delete set null,
  buyer_id text references public.buyers(buyer_id) on delete set null,
  buyer_name text not null,
  buyer_email text not null,
  buyer_phone text,
  farmer_uid uuid references auth.users(id) on delete set null,
  farmer_id text references public.farmers(farmer_id) on delete set null,
  farmer_name text not null,
  farmer_phone text not null,
  location text not null,
  quantity_kg numeric(12, 2) not null check (quantity_kg > 0),
  price_per_kg numeric(10, 2) not null check (price_per_kg > 0),
  total_price numeric(12, 2) not null check (total_price >= 0),
  farmer_payout_amount numeric(12, 2) not null default 0,
  platform_commission_amount numeric(12, 2) not null default 0,
  settlement_status text not null default 'pending_manual_settlement' check (settlement_status in (
    'pending_manual_settlement', 'scheduled_split', 'settled', 'refunded'
  )),
  payment_status text not null default 'pending' check (payment_status in (
    'pending', 'paid', 'failed', 'refunded'
  )),
  payment_ref text,
  fulfillment text not null default 'pickup' check (fulfillment in ('pickup', 'delivery')),
  note text,
  feedback_call_opt_in boolean not null default true,
  preferred_language text not null default 'en-IN',
  status text not null default 'confirmed' check (status in (
    'reserved', 'confirmed', 'delivered', 'completed', 'cancelled'
  )),
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_orders_product_id on public.orders(product_id);
create index if not exists idx_orders_buyer_uid on public.orders(buyer_uid);
create index if not exists idx_orders_farmer_uid on public.orders(farmer_uid);
create index if not exists idx_orders_status on public.orders(status);

drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at
  before update on public.orders
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. MESSAGES (Foreign key references ACTUAL public.products(id))
-- -----------------------------------------------------------------------------
create table if not exists public.messages (
  message_id text primary key,
  product_id uuid references public.products(id) on delete set null,
  sender_uid uuid references auth.users(id) on delete set null,
  farmer_uid uuid references auth.users(id) on delete set null,
  buyer_uid uuid references auth.users(id) on delete set null,
  sender_role text not null check (sender_role in ('farmer', 'buyer')),
  sender_name text not null,
  text text not null check (char_length(text) >= 1 and char_length(text) <= 2000),
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_product_id on public.messages(product_id);
create index if not exists idx_messages_participants on public.messages(farmer_uid, buyer_uid);

-- -----------------------------------------------------------------------------
-- 7. FARM VISITS
-- -----------------------------------------------------------------------------
create table if not exists public.farm_visits (
  visit_id text primary key,
  farmer_id text references public.farmers(farmer_id) on delete cascade,
  farmer_uid uuid references auth.users(id) on delete set null,
  farmer_name text not null,
  farmer_phone text not null,
  location text not null,
  agro_twin_score integer not null default 80,
  buyer_uid uuid references auth.users(id) on delete set null,
  buyer_name text not null,
  buyer_email text not null,
  buyer_phone text,
  preferred_date date not null,
  time_slot text not null,
  visitors_count integer not null check (visitors_count >= 1 and visitors_count <= 25),
  purpose text not null,
  notes text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'rescheduled')),
  reschedule_date date,
  reschedule_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_farm_visits_farmer_id on public.farm_visits(farmer_id);
create index if not exists idx_farm_visits_buyer_uid on public.farm_visits(buyer_uid);

drop trigger if exists trg_farm_visits_updated_at on public.farm_visits;
create trigger trg_farm_visits_updated_at
  before update on public.farm_visits
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 8. AGRO TWINS
-- -----------------------------------------------------------------------------
create table if not exists public.agro_twins (
  twin_id text primary key,
  farmer_id text references public.farmers(farmer_id) on delete cascade,
  owner_uid uuid references auth.users(id) on delete set null,
  farmer_name text not null,
  location text not null,
  image_url text,
  overall_health_score integer not null check (overall_health_score >= 0 and overall_health_score <= 100),
  best_zone_headline text not null,
  verdict_summary text not null,
  soil_assessment text not null,
  irrigation_priority text not null,
  soil_inputs jsonb not null default '{}'::jsonb,
  zones jsonb not null default '[]'::jsonb,
  crop_predictions jsonb not null default '[]'::jsonb,
  water_slider integer not null default 68,
  fertilizer_slider integer not null default 65,
  analysis_source text default 'gemini_server',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_agro_twins_farmer_id on public.agro_twins(farmer_id);

drop trigger if exists trg_agro_twins_updated_at on public.agro_twins;
create trigger trg_agro_twins_updated_at
  before update on public.agro_twins
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 9. NOTIFICATIONS (Server-Side Queue)
-- -----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  event_key text unique not null,
  event_type text not null,
  channel text not null default 'email' check (channel in ('email')),
  recipient text not null,
  subject text not null,
  summary text not null,
  html_body text,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in (
    'pending', 'sent', 'failed', 'skipped_unconfigured'
  )),
  attempts integer not null default 0,
  last_error text,
  provider_message_id text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_notifications_status on public.notifications(status);
create index if not exists idx_notifications_event_type on public.notifications(event_type);

drop trigger if exists trg_notifications_updated_at on public.notifications;
create trigger trg_notifications_updated_at
  before update on public.notifications
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 10. TRANSACTION LOGS
-- -----------------------------------------------------------------------------
create table if not exists public.transaction_logs (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders(order_id) on delete cascade,
  event_type text not null,
  total_amount numeric(12, 2) not null,
  farmer_payout_amount numeric(12, 2) not null,
  platform_commission_amount numeric(12, 2) not null,
  payment_status text not null,
  payment_ref text,
  settlement_provider text not null default 'manual_pending_integration',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_transaction_logs_order_id on public.transaction_logs(order_id);

-- -----------------------------------------------------------------------------
-- 11. FEEDBACK CALLS (Stores Free In-App AI Voice Feedback Sessions)
-- -----------------------------------------------------------------------------
create table if not exists public.feedback_calls (
  call_id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders(order_id) on delete cascade,
  buyer_id text references public.buyers(buyer_id) on delete set null,
  buyer_uid uuid references auth.users(id) on delete set null,
  farmer_id text references public.farmers(farmer_id) on delete set null,
  farmer_uid uuid references auth.users(id) on delete set null,
  buyer_name text not null,
  farmer_name text not null,
  crop_name text not null,
  buyer_phone text not null default 'in_app_voice',
  language text not null default 'en-IN',
  status text not null default 'completed',
  recording_consent boolean not null default false,
  transcript jsonb not null default '[]'::jsonb,
  current_question_index integer not null default 0,
  ai_summary text,
  satisfaction_score integer check (satisfaction_score is null or (satisfaction_score >= 0 and satisfaction_score <= 100)),
  scheduled_at timestamptz not null default now(),
  completed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_feedback_calls_order_id on public.feedback_calls(order_id);

drop trigger if exists trg_feedback_calls_updated_at on public.feedback_calls;
create trigger trg_feedback_calls_updated_at
  before update on public.feedback_calls
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 12. FEEDBACK RESPONSES
-- -----------------------------------------------------------------------------
create table if not exists public.feedback_responses (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders(order_id) on delete cascade,
  call_id uuid references public.feedback_calls(call_id) on delete set null,
  buyer_uid uuid references auth.users(id) on delete set null,
  farmer_id text references public.farmers(farmer_id) on delete set null,
  farmer_uid uuid references auth.users(id) on delete set null,
  source text not null default 'in_app' check (source in ('voice_call', 'in_app')),
  received_successfully boolean,
  quality_satisfied boolean,
  was_fresh boolean,
  price_reasonable boolean,
  farmer_experience text,
  would_purchase_again boolean,
  suggestions text,
  satisfaction_score integer check (satisfaction_score is null or (satisfaction_score >= 0 and satisfaction_score <= 100)),
  ai_summary text,
  created_at timestamptz not null default now()
);

create index if not exists idx_feedback_responses_order_id on public.feedback_responses(order_id);
create index if not exists idx_feedback_responses_farmer_id on public.feedback_responses(farmer_id);

-- -----------------------------------------------------------------------------
-- ROW LEVEL SECURITY (RLS) ON ALL NEW TABLES
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.farmers enable row level security;
alter table public.buyers enable row level security;
alter table public.orders enable row level security;
alter table public.messages enable row level security;
alter table public.farm_visits enable row level security;
alter table public.agro_twins enable row level security;
alter table public.notifications enable row level security;
alter table public.transaction_logs enable row level security;
alter table public.feedback_calls enable row level security;
alter table public.feedback_responses enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles for select using (auth.uid() = id);
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles for insert with check (auth.uid() = id);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles for update using (auth.uid() = id);

drop policy if exists "farmers_public_read" on public.farmers;
create policy "farmers_public_read" on public.farmers for select using (account_status <> 'suspended' or auth.uid() = owner_uid);
drop policy if exists "farmers_insert_own" on public.farmers;
create policy "farmers_insert_own" on public.farmers for insert with check (auth.uid() = owner_uid);
drop policy if exists "farmers_update_own" on public.farmers;
create policy "farmers_update_own" on public.farmers for update using (auth.uid() = owner_uid);

drop policy if exists "buyers_select_own" on public.buyers;
create policy "buyers_select_own" on public.buyers for select using (auth.uid() = owner_uid);
drop policy if exists "buyers_insert_own" on public.buyers;
create policy "buyers_insert_own" on public.buyers for insert with check (auth.uid() = owner_uid);
drop policy if exists "buyers_update_own" on public.buyers;
create policy "buyers_update_own" on public.buyers for update using (auth.uid() = owner_uid);

drop policy if exists "orders_select_participant" on public.orders;
create policy "orders_select_participant" on public.orders for select using (auth.uid() = buyer_uid or auth.uid() = farmer_uid);
drop policy if exists "orders_insert_buyer" on public.orders;
create policy "orders_insert_buyer" on public.orders for insert with check (auth.uid() = buyer_uid);
drop policy if exists "orders_update_participant" on public.orders;
create policy "orders_update_participant" on public.orders for update using (auth.uid() = buyer_uid or auth.uid() = farmer_uid);

drop policy if exists "messages_select_participant" on public.messages;
create policy "messages_select_participant" on public.messages for select using (
  auth.uid() = sender_uid or auth.uid() = farmer_uid or auth.uid() = buyer_uid
);
drop policy if exists "messages_insert_sender" on public.messages;
create policy "messages_insert_sender" on public.messages for insert with check (auth.uid() = sender_uid);

drop policy if exists "farm_visits_select_participant" on public.farm_visits;
create policy "farm_visits_select_participant" on public.farm_visits for select using (
  auth.uid() = buyer_uid or auth.uid() = farmer_uid
);
drop policy if exists "farm_visits_insert_buyer" on public.farm_visits;
create policy "farm_visits_insert_buyer" on public.farm_visits for insert with check (auth.uid() = buyer_uid);
drop policy if exists "farm_visits_update_participant" on public.farm_visits;
create policy "farm_visits_update_participant" on public.farm_visits for update using (
  auth.uid() = buyer_uid or auth.uid() = farmer_uid
);

drop policy if exists "agro_twins_public_read" on public.agro_twins;
create policy "agro_twins_public_read" on public.agro_twins for select using (true);
drop policy if exists "agro_twins_insert_own" on public.agro_twins;
create policy "agro_twins_insert_own" on public.agro_twins for insert with check (auth.uid() = owner_uid);
drop policy if exists "agro_twins_update_own" on public.agro_twins;
create policy "agro_twins_update_own" on public.agro_twins for update using (auth.uid() = owner_uid);
drop policy if exists "agro_twins_delete_own" on public.agro_twins;
create policy "agro_twins_delete_own" on public.agro_twins for delete using (auth.uid() = owner_uid);

drop policy if exists "notifications_no_client_access" on public.notifications;
create policy "notifications_no_client_access" on public.notifications for all using (false);

drop policy if exists "transaction_logs_participant_read" on public.transaction_logs;
create policy "transaction_logs_participant_read" on public.transaction_logs for select using (
  exists (
    select 1 from public.orders o
    where o.order_id = transaction_logs.order_id
      and (o.buyer_uid = auth.uid() or o.farmer_uid = auth.uid())
  )
);

drop policy if exists "feedback_calls_buyer_select" on public.feedback_calls;
create policy "feedback_calls_buyer_select" on public.feedback_calls for select using (auth.uid() = buyer_uid);

drop policy if exists "feedback_responses_participant_read" on public.feedback_responses;
create policy "feedback_responses_participant_read" on public.feedback_responses for select using (
  auth.uid() = buyer_uid or auth.uid() = farmer_uid
);
drop policy if exists "feedback_responses_buyer_insert" on public.feedback_responses;
create policy "feedback_responses_buyer_insert" on public.feedback_responses for insert with check (
  auth.uid() = buyer_uid
);

-- -----------------------------------------------------------------------------
-- STORAGE BUCKETS
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values
  ('produce-images', 'produce-images', true),
  ('farm-photos', 'farm-photos', true),
  ('feedback-recordings', 'feedback-recordings', false)
on conflict (id) do nothing;

drop policy if exists "produce_images_read" on storage.objects;
create policy "produce_images_read" on storage.objects for select using (bucket_id = 'produce-images');
drop policy if exists "produce_images_upload" on storage.objects;
create policy "produce_images_upload" on storage.objects for insert with check (bucket_id = 'produce-images' and auth.role() = 'authenticated');

drop policy if exists "farm_photos_read" on storage.objects;
create policy "farm_photos_read" on storage.objects for select using (bucket_id = 'farm-photos');
drop policy if exists "farm_photos_upload" on storage.objects;
create policy "farm_photos_upload" on storage.objects for insert with check (bucket_id = 'farm-photos' and auth.role() = 'authenticated');

drop policy if exists "feedback_recordings_deny_public" on storage.objects;
create policy "feedback_recordings_deny_public" on storage.objects for select using (bucket_id = 'feedback-recordings' and false);

-- -----------------------------------------------------------------------------
-- REALTIME PUBLICATION
-- -----------------------------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table public.products;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.orders;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.farm_visits;
exception when duplicate_object then null;
end $$;
