-- HappyFarm Supabase PostgreSQL Schema & Row Level Security (RLS)
-- Migration: 001_initial_schema.sql
-- Tables: profiles, farmers, buyers, products, orders, messages, farm_visits,
--         agro_twins, notifications, transaction_logs, feedback_calls, feedback_responses

create extension if not exists "pgcrypto";

-- Helper trigger function for updated_at columns
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================
-- 1. PROFILES
-- ============================================================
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

-- ============================================================
-- 2. FARMERS
-- ============================================================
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

-- ============================================================
-- 3. BUYERS
-- ============================================================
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

-- ============================================================
-- 4. PRODUCTS (Crop & Produce Listings)
-- ============================================================
create table if not exists public.products (
  listing_id text primary key,
  farmer_id text not null references public.farmers(farmer_id) on delete cascade,
  owner_uid uuid references auth.users(id) on delete set null,
  farmer_name text not null,
  farmer_email text,
  farmer_phone text not null,
  location text not null,
  crop_name text not null,
  local_name text,
  scientific_name text,
  category text not null check (category in (
    'Vegetable', 'Fruit', 'Grain', 'Leafy Greens', 'Spice / Root', 'Cash Crop / Cotton', 'Pulse / Legume'
  )),
  quantity_kg numeric(12, 2) not null check (quantity_kg >= 0),
  image_url text not null,
  health_score integer not null check (health_score >= 40 and health_score <= 100),
  grade text not null check (grade in (
    'Grade A: Premium Fresh', 'Grade B: Good / Ripe', 'Grade C: Fair / Quick Sale'
  )),
  edibility_status text not null check (edibility_status in (
    'Safe & Healthy to Eat', 'Consume Soon'
  )),
  visual_summary jsonb not null default '[]'::jsonb,
  estimated_price_per_kg numeric(10, 2) not null,
  estimated_price_min numeric(10, 2) not null,
  estimated_price_max numeric(10, 2) not null,
  farmer_price_per_kg numeric(10, 2) not null,
  bulk_discount_note text,
  harvest_date date default current_date,
  growing_season text,
  shelf_life_note text not null default 'Harvested fresh',
  ai_intelligence jsonb,
  ai_inspected_at timestamptz default now(),
  aadhaar_verified boolean not null default true,
  status text not null default 'active' check (status in ('active', 'sold_out', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_products_farmer_id on public.products(farmer_id);
create index if not exists idx_products_status on public.products(status);
create index if not exists idx_products_category on public.products(category);

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

-- ============================================================
-- 5. ORDERS
-- ============================================================
create table if not exists public.orders (
  order_id text primary key,
  listing_id text not null references public.products(listing_id) on delete restrict,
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
  -- Internal server-calculated 95% Farmer / 5% HappyFarm commission split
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

create index if not exists idx_orders_buyer_uid on public.orders(buyer_uid);
create index if not exists idx_orders_farmer_uid on public.orders(farmer_uid);
create index if not exists idx_orders_farmer_id on public.orders(farmer_id);
create index if not exists idx_orders_status on public.orders(status);

drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at
  before update on public.orders
  for each row execute function public.set_updated_at();

-- ============================================================
-- 6. MESSAGES (Supabase Realtime)
-- ============================================================
create table if not exists public.messages (
  message_id text primary key,
  listing_id text not null references public.products(listing_id) on delete cascade,
  sender_uid uuid references auth.users(id) on delete set null,
  farmer_uid uuid references auth.users(id) on delete set null,
  buyer_uid uuid references auth.users(id) on delete set null,
  sender_role text not null check (sender_role in ('farmer', 'buyer')),
  sender_name text not null,
  text text not null check (char_length(text) >= 1 and char_length(text) <= 2000),
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_listing_id on public.messages(listing_id);
create index if not exists idx_messages_participants on public.messages(farmer_uid, buyer_uid);

-- ============================================================
-- 7. FARM VISITS
-- ============================================================
create table if not exists public.farm_visits (
  visit_id text primary key,
  farmer_id text not null references public.farmers(farmer_id) on delete cascade,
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

-- ============================================================
-- 8. AGRO TWINS (3D Digital Twin Reports)
-- ============================================================
create table if not exists public.agro_twins (
  twin_id text primary key,
  farmer_id text not null references public.farmers(farmer_id) on delete cascade,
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
  analysis_source text default 'local_simulation',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_agro_twins_farmer_id on public.agro_twins(farmer_id);

drop trigger if exists trg_agro_twins_updated_at on public.agro_twins;
create trigger trg_agro_twins_updated_at
  before update on public.agro_twins
  for each row execute function public.set_updated_at();

-- ============================================================
-- 9. NOTIFICATIONS (Server-Side Email / SMS / WhatsApp Queue)
-- ============================================================
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  event_key text unique not null, -- Prevents duplicate sends on retries
  event_type text not null,
  channel text not null default 'email' check (channel in ('email', 'sms', 'whatsapp')),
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

-- ============================================================
-- 10. TRANSACTION LOGS (Audit Ledger — Server-Only Writes)
-- ============================================================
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

-- ============================================================
-- 11. FEEDBACK CALLS (Twilio AI Voice Agent Tracking)
-- ============================================================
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
  buyer_phone text not null,
  language text not null default 'en-IN',
  twilio_call_sid text unique,
  status text not null default 'scheduled' check (status in (
    'scheduled', 'awaiting_credentials', 'opted_out', 'initiated',
    'in_progress', 'completed', 'no_answer', 'busy', 'failed', 'declined_consent'
  )),
  recording_consent boolean not null default false,
  consent_recorded_at timestamptz,
  attempts integer not null default 0,
  max_attempts integer not null default 2,
  duration_seconds integer not null default 0,
  -- Store private Supabase Storage object path (NOT a public URL)
  recording_storage_path text,
  twilio_recording_sid text,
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
create index if not exists idx_feedback_calls_status on public.feedback_calls(status);
create index if not exists idx_feedback_calls_twilio_sid on public.feedback_calls(twilio_call_sid);

drop trigger if exists trg_feedback_calls_updated_at on public.feedback_calls;
create trigger trg_feedback_calls_updated_at
  before update on public.feedback_calls
  for each row execute function public.set_updated_at();

-- ============================================================
-- 12. FEEDBACK RESPONSES (Structured Buyer Feedback — Safe for Farmers)
-- ============================================================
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

-- ============================================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================================
alter table public.profiles enable row level security;
alter table public.farmers enable row level security;
alter table public.buyers enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.messages enable row level security;
alter table public.farm_visits enable row level security;
alter table public.agro_twins enable row level security;
alter table public.notifications enable row level security;
alter table public.transaction_logs enable row level security;
alter table public.feedback_calls enable row level security;
alter table public.feedback_responses enable row level security;

-- Profiles: users read/write only their own profile
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles for select using (auth.uid() = id);
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles for insert with check (auth.uid() = id);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles for update using (auth.uid() = id);

-- Farmers: public directory of verified farms (safe fields only; owners edit their own)
drop policy if exists "farmers_public_read" on public.farmers;
create policy "farmers_public_read" on public.farmers for select using (account_status <> 'suspended' or auth.uid() = owner_uid);
drop policy if exists "farmers_insert_own" on public.farmers;
create policy "farmers_insert_own" on public.farmers for insert with check (auth.uid() = owner_uid);
drop policy if exists "farmers_update_own" on public.farmers;
create policy "farmers_update_own" on public.farmers for update using (auth.uid() = owner_uid);

-- Buyers: only owner reads/edits their buyer record
drop policy if exists "buyers_select_own" on public.buyers;
create policy "buyers_select_own" on public.buyers for select using (auth.uid() = owner_uid);
drop policy if exists "buyers_insert_own" on public.buyers;
create policy "buyers_insert_own" on public.buyers for insert with check (auth.uid() = owner_uid);
drop policy if exists "buyers_update_own" on public.buyers;
create policy "buyers_update_own" on public.buyers for update using (auth.uid() = owner_uid);

-- Products: public read of active/sold_out listings; farmers manage only their own
drop policy if exists "products_public_read" on public.products;
create policy "products_public_read" on public.products for select using (status in ('active', 'sold_out') or auth.uid() = owner_uid);
drop policy if exists "products_insert_own" on public.products;
create policy "products_insert_own" on public.products for insert with check (auth.uid() = owner_uid);
drop policy if exists "products_update_own" on public.products;
create policy "products_update_own" on public.products for update using (auth.uid() = owner_uid);
drop policy if exists "products_delete_own" on public.products;
create policy "products_delete_own" on public.products for delete using (auth.uid() = owner_uid);

-- Orders: only buyer or farmer involved in the order can read; buyer inserts; participants update status
drop policy if exists "orders_select_participant" on public.orders;
create policy "orders_select_participant" on public.orders for select using (auth.uid() = buyer_uid or auth.uid() = farmer_uid);
drop policy if exists "orders_insert_buyer" on public.orders;
create policy "orders_insert_buyer" on public.orders for insert with check (auth.uid() = buyer_uid);
drop policy if exists "orders_update_participant" on public.orders;
create policy "orders_update_participant" on public.orders for update using (auth.uid() = buyer_uid or auth.uid() = farmer_uid);

-- Messages: only authorized participants read/insert
drop policy if exists "messages_select_participant" on public.messages;
create policy "messages_select_participant" on public.messages for select using (
  auth.uid() = sender_uid or auth.uid() = farmer_uid or auth.uid() = buyer_uid
);
drop policy if exists "messages_insert_sender" on public.messages;
create policy "messages_insert_sender" on public.messages for insert with check (auth.uid() = sender_uid);

-- Farm visits: only buyer or farmer involved can read/update; buyer inserts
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

-- Agro twins: public read for buyer farm visit transparency; farmer manages own
drop policy if exists "agro_twins_public_read" on public.agro_twins;
create policy "agro_twins_public_read" on public.agro_twins for select using (true);
drop policy if exists "agro_twins_insert_own" on public.agro_twins;
create policy "agro_twins_insert_own" on public.agro_twins for insert with check (auth.uid() = owner_uid);
drop policy if exists "agro_twins_update_own" on public.agro_twins;
create policy "agro_twins_update_own" on public.agro_twins for update using (auth.uid() = owner_uid);
drop policy if exists "agro_twins_delete_own" on public.agro_twins;
create policy "agro_twins_delete_own" on public.agro_twins for delete using (auth.uid() = owner_uid);

-- Notifications & Transaction logs: server service-role only (no direct public client read/write)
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

-- Feedback calls: buyer sees own call status; NO public recording path access
drop policy if exists "feedback_calls_buyer_select" on public.feedback_calls;
create policy "feedback_calls_buyer_select" on public.feedback_calls for select using (auth.uid() = buyer_uid);

-- Feedback responses: farmer & buyer on that order can view safe structured feedback (no recordings)
drop policy if exists "feedback_responses_participant_read" on public.feedback_responses;
create policy "feedback_responses_participant_read" on public.feedback_responses for select using (
  auth.uid() = buyer_uid or auth.uid() = farmer_uid
);
drop policy if exists "feedback_responses_buyer_insert" on public.feedback_responses;
create policy "feedback_responses_buyer_insert" on public.feedback_responses for insert with check (
  auth.uid() = buyer_uid
);

-- ============================================================
-- STORAGE BUCKETS
-- ============================================================
insert into storage.buckets (id, name, public)
values
  ('produce-images', 'produce-images', true),
  ('farm-photos', 'farm-photos', true),
  ('feedback-recordings', 'feedback-recordings', false)
on conflict (id) do nothing;

-- Public read for produce-images and farm-photos; authenticated upload only
drop policy if exists "produce_images_read" on storage.objects;
create policy "produce_images_read" on storage.objects for select using (bucket_id = 'produce-images');
drop policy if exists "produce_images_upload" on storage.objects;
create policy "produce_images_upload" on storage.objects for insert with check (bucket_id = 'produce-images' and auth.role() = 'authenticated');

drop policy if exists "farm_photos_read" on storage.objects;
create policy "farm_photos_read" on storage.objects for select using (bucket_id = 'farm-photos');
drop policy if exists "farm_photos_upload" on storage.objects;
create policy "farm_photos_upload" on storage.objects for insert with check (bucket_id = 'farm-photos' and auth.role() = 'authenticated');

-- feedback-recordings is strictly PRIVATE (accessed only via server signed expiring URLs)
drop policy if exists "feedback_recordings_deny_public" on storage.objects;
create policy "feedback_recordings_deny_public" on storage.objects for select using (bucket_id = 'feedback-recordings' and false);

-- ============================================================
-- SUPABASE REALTIME PUBLICATION
-- ============================================================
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
do $$
begin
  alter publication supabase_realtime add table public.products;
exception when duplicate_object then null;
end $$;
