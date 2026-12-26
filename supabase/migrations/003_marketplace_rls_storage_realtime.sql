-- =============================================================================
-- HappyFarm Shared Real-Time Marketplace Security, Storage & Realtime Setup
-- Migration: 003_marketplace_rls_storage_realtime.sql
--
-- SAFETY GUARANTEES:
--   * Does NOT drop tables or delete/modify any existing product records.
--   * Does NOT add nonexistent columns like `listing_id`.
--   * Keeps Row Level Security (RLS) ENABLED on `public.products`.
--   * Safe & idempotent to run in Supabase SQL Editor:
--     https://supabase.com/dashboard/project/qjhejcbzuoeqreajmdvk/sql/new
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Lock down `public.products` RLS (Closes anonymous INSERT vulnerability!)
-- -----------------------------------------------------------------------------
alter table public.products enable row level security;

-- Drop any legacy/permissive policies on `public.products` so anon inserts
-- cannot remain open under an older dashboard-generated policy name.
do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public' and tablename = 'products'
  loop
    execute format('drop policy if exists %I on public.products', pol.policyname);
  end loop;
end $$;

-- Anyone (public visitors, buyers, farmers) can browse active / sold_out listings;
-- authenticated owners can also see their own archived drafts.
create policy "products_public_select_active" on public.products
  for select
  to anon, authenticated
  using (status in ('active', 'sold_out') or auth.uid() = seller_id);

-- ONLY authenticated users can insert, and seller_id MUST equal auth.uid().
-- Anonymous inserts are strictly blocked.
create policy "products_authenticated_insert_own" on public.products
  for insert
  to authenticated
  with check (
    auth.uid() is not null
    and seller_id = auth.uid()
    and status in ('active', 'sold_out', 'archived')
  );

-- Farmers can update ONLY their own products.
create policy "products_authenticated_update_own" on public.products
  for update
  to authenticated
  using (seller_id = auth.uid())
  with check (seller_id = auth.uid());

-- Farmers can delete ONLY their own products.
create policy "products_authenticated_delete_own" on public.products
  for delete
  to authenticated
  using (seller_id = auth.uid());

-- Helpful index for newest-first shared marketplace queries
create index if not exists idx_products_status_created_at
  on public.products (status, created_at desc);

create index if not exists idx_products_seller_id
  on public.products (seller_id);

-- -----------------------------------------------------------------------------
-- 2. Persistent Public Image Buckets (`produce-images`, `farm-photos`)
--    + Private Audio Bucket (`feedback-recordings`)
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values
  ('produce-images', 'produce-images', true),
  ('farm-photos', 'farm-photos', true),
  ('feedback-recordings', 'feedback-recordings', false)
on conflict (id) do update
set public = excluded.public;

-- Cleanly recreate storage policies for HappyFarm buckets
drop policy if exists "produce_images_read" on storage.objects;
drop policy if exists "produce_images_upload" on storage.objects;
drop policy if exists "produce_images_update_own" on storage.objects;
drop policy if exists "produce_images_delete_own" on storage.objects;

create policy "produce_images_read" on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'produce-images');

create policy "produce_images_upload" on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'produce-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "produce_images_update_own" on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'produce-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "produce_images_delete_own" on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'produce-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "farm_photos_read" on storage.objects;
drop policy if exists "farm_photos_upload" on storage.objects;
drop policy if exists "farm_photos_update_own" on storage.objects;
drop policy if exists "farm_photos_delete_own" on storage.objects;

create policy "farm_photos_read" on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'farm-photos');

create policy "farm_photos_upload" on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'farm-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "farm_photos_update_own" on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'farm-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "farm_photos_delete_own" on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'farm-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "feedback_recordings_deny_public" on storage.objects;
create policy "feedback_recordings_deny_public" on storage.objects
  for select
  using (bucket_id = 'feedback-recordings' and false);

-- -----------------------------------------------------------------------------
-- 3. Supabase Realtime for `public.products`
--    `replica identity full` ensures DELETE payloads carry `old.id`.
-- -----------------------------------------------------------------------------
alter table public.products replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.products;
exception
  when duplicate_object then null;
end $$;

-- -----------------------------------------------------------------------------
-- 4. Verification Queries (Read-only — inspect output in SQL Editor)
-- -----------------------------------------------------------------------------
-- Check RLS enabled on public.products:
select relname as table_name, relrowsecurity as rls_enabled
from pg_class
where relname = 'products' and relnamespace = 'public'::regnamespace;

-- Check active policies on public.products:
select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'products'
order by policyname;

-- Check storage buckets:
select id, name, public
from storage.buckets
where id in ('produce-images', 'farm-photos', 'feedback-recordings')
order by id;

-- Check Realtime publication membership:
select pubname, schemaname, tablename
from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'public'
order by tablename;
