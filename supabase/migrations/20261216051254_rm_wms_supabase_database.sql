create table if not exists public.rm_sku_catalog (
  product_code text primary key,
  product_name text not null check (length(btrim(product_name)) between 1 and 500),
  unit text not null check (length(btrim(unit)) between 1 and 80),
  suppliers text[] not null default '{}',
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint rm_sku_catalog_code_chk check (product_code = upper(btrim(product_code)) and length(product_code) between 1 and 100)
);
create table if not exists public.rm_incoming_tags (
  id uuid primary key,
  batch_id uuid not null,
  pallet_index integer not null check (pallet_index > 0),
  pallet_count integer not null check (pallet_count between 1 and 100),
  receiving_no text not null check (length(btrim(receiving_no)) between 1 and 80),
  receiver text not null check (length(btrim(receiver)) between 1 and 100),
  supplier_name text not null default '' check (length(supplier_name) <= 200),
  received_date date not null,
  received_time time not null,
  product_code text not null check (length(btrim(product_code)) between 1 and 100),
  product_name text not null check (length(btrim(product_name)) between 1 and 500),
  lot_no text not null check (length(btrim(lot_no)) between 1 and 120),
  pallet_qty numeric(15,3) not null check (pallet_qty > 0),
  total_qty numeric(15,3) not null check (total_qty > 0),
  unit text not null check (length(btrim(unit)) between 1 and 80),
  mfg_date date not null,
  expiry_date date not null,
  shelf_life text not null check (length(btrim(shelf_life)) between 1 and 80),
  status text not null default 'pending' check (status in ('pending','stored','consumed')),
  slot_id text,
  location text,
  storer text,
  stored_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  constraint rm_incoming_tag_index_chk check (pallet_index <= pallet_count),
  constraint rm_incoming_tag_dates_chk check (expiry_date >= mfg_date)
);
create index if not exists rm_incoming_tags_created_idx on public.rm_incoming_tags (created_at desc);
create index if not exists rm_incoming_tags_batch_idx on public.rm_incoming_tags (batch_id, pallet_index);
create table if not exists public.rm_floorplan_items (
  id uuid primary key default gen_random_uuid(),
  slot_id text not null check (length(btrim(slot_id)) between 1 and 40),
  location text not null check (length(btrim(location)) between 1 and 40),
  product_code text not null check (length(btrim(product_code)) between 1 and 100),
  product_name text not null check (length(btrim(product_name)) between 1 and 500),
  supplier_name text not null default '',
  lot_no text not null,
  quantity numeric(15,3) not null check (quantity > 0),
  unit text not null,
  received_date date not null,
  mfg_date date not null,
  expiry_date date not null,
  shelf_life text not null,
  inbound_tag_id uuid not null unique references public.rm_incoming_tags(id),
  created_at timestamptz not null default clock_timestamp()
);
alter table public.rm_sku_catalog enable row level security;
alter table public.rm_incoming_tags enable row level security;
alter table public.rm_floorplan_items enable row level security;
revoke all on public.rm_sku_catalog, public.rm_incoming_tags, public.rm_floorplan_items from anon, authenticated;
grant all on public.rm_sku_catalog, public.rm_incoming_tags, public.rm_floorplan_items to service_role;
create or replace function public.rm_store_incoming_tag(p_tag_id uuid, p_slot_id text, p_location text, p_storer text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tag public.rm_incoming_tags%rowtype;
begin
  if length(btrim(coalesce(p_slot_id,''))) not between 1 and 40
     or length(btrim(coalesce(p_location,''))) not between 1 and 40
     or length(btrim(coalesce(p_storer,''))) not between 1 and 100 then
    raise exception 'ข้อมูลตำแหน่งหรือผู้จัดเก็บไม่ถูกต้อง';
  end if;
  select * into v_tag from public.rm_incoming_tags where id=p_tag_id and status='pending' for update;
  if not found then raise exception 'ไม่พบป้ายที่รอจัดเก็บ'; end if;
  insert into public.rm_floorplan_items
    (slot_id,location,product_code,product_name,supplier_name,lot_no,quantity,unit,received_date,mfg_date,expiry_date,shelf_life,inbound_tag_id)
  values
    (btrim(p_slot_id),btrim(p_location),v_tag.product_code,v_tag.product_name,v_tag.supplier_name,v_tag.lot_no,v_tag.pallet_qty,v_tag.unit,v_tag.received_date,v_tag.mfg_date,v_tag.expiry_date,v_tag.shelf_life,v_tag.id);
  update public.rm_incoming_tags
    set status='stored', slot_id=btrim(p_slot_id), location=btrim(p_location), storer=btrim(p_storer), stored_at=clock_timestamp()
    where id=p_tag_id returning * into v_tag;
  return to_jsonb(v_tag);
end;
$$;
revoke all on function public.rm_store_incoming_tag(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.rm_store_incoming_tag(uuid,text,text,text) to service_role;
