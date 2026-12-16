create table if not exists public.rm_floorplan_slots (
  slot_id text primary key check (length(btrim(slot_id)) between 1 and 40),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.rm_floorplan_slots enable row level security;
revoke all on public.rm_floorplan_slots from anon, authenticated;
grant all on public.rm_floorplan_slots to service_role;

create or replace function public.rm_save_slot(p_slot_id text, p_items jsonb)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare v_updated timestamptz;
begin
  if length(btrim(coalesce(p_slot_id,''))) not between 1 and 40
     or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) > 200 then
    raise exception 'ข้อมูลตำแหน่งคลังไม่ถูกต้อง';
  end if;
  insert into public.rm_floorplan_slots(slot_id,items,updated_at)
    values(btrim(p_slot_id),p_items,clock_timestamp())
  on conflict(slot_id) do update set items=excluded.items, updated_at=excluded.updated_at
  returning updated_at into v_updated;
  return v_updated;
end;
$$;
revoke all on function public.rm_save_slot(text,jsonb) from public, anon, authenticated;
grant execute on function public.rm_save_slot(text,jsonb) to service_role;

create or replace function public.rm_store_incoming_tag(p_tag_id uuid, p_slot_id text, p_location text, p_storer text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tag public.rm_incoming_tags%rowtype;
  v_item jsonb;
begin
  if length(btrim(coalesce(p_slot_id,''))) not between 1 and 40
     or length(btrim(coalesce(p_location,''))) not between 1 and 40
     or length(btrim(coalesce(p_storer,''))) not between 1 and 100 then
    raise exception 'ข้อมูลตำแหน่งหรือผู้จัดเก็บไม่ถูกต้อง';
  end if;
  select * into v_tag from public.rm_incoming_tags where id=p_tag_id and status='pending' for update;
  if not found then raise exception 'ไม่พบป้ายที่รอจัดเก็บ'; end if;
  update public.rm_incoming_tags
    set status='stored', slot_id=btrim(p_slot_id), location=btrim(p_location), storer=btrim(p_storer), stored_at=clock_timestamp()
    where id=p_tag_id returning * into v_tag;
  v_item := jsonb_build_object('code',v_tag.product_code,'name',v_tag.product_name,'supplier',v_tag.supplier_name,
    'lot',v_tag.lot_no,'qty_received',v_tag.pallet_qty,'unit',v_tag.unit,'received_date',v_tag.received_date,
    'mfg_date',v_tag.mfg_date,'expiry_date',v_tag.expiry_date,'shelf_life',v_tag.shelf_life,'inboundTagId',v_tag.id);
  insert into public.rm_floorplan_slots(slot_id,items,updated_at)
    values(btrim(p_slot_id),jsonb_build_array(v_item),clock_timestamp())
  on conflict(slot_id) do update set items=public.rm_floorplan_slots.items || excluded.items, updated_at=excluded.updated_at;
  return to_jsonb(v_tag);
end;
$$;
