drop function if exists public.rm_save_slot(text,jsonb);
create or replace function public.rm_save_slot(p_slot_id text, p_items jsonb, p_expected_updated_at timestamptz)
returns jsonb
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
  if p_expected_updated_at is null then
    insert into public.rm_floorplan_slots(slot_id,items,updated_at)
      values(btrim(p_slot_id),p_items,clock_timestamp())
    on conflict(slot_id) do nothing
    returning updated_at into v_updated;
  else
    update public.rm_floorplan_slots set items=p_items,updated_at=clock_timestamp()
      where slot_id=btrim(p_slot_id) and updated_at=p_expected_updated_at
      returning updated_at into v_updated;
  end if;
  if v_updated is null then return jsonb_build_object('conflict',true); end if;
  return jsonb_build_object('conflict',false,'updated_at',v_updated);
end;
$$;
revoke all on function public.rm_save_slot(text,jsonb,timestamptz) from public, anon, authenticated;
grant execute on function public.rm_save_slot(text,jsonb,timestamptz) to service_role;

create or replace function public.rm_store_incoming_tag(p_tag_id uuid, p_slot_id text, p_location text, p_storer text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tag public.rm_incoming_tags%rowtype;
  v_item jsonb;
  v_slot_updated timestamptz;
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
  on conflict(slot_id) do update
    set items=case when public.rm_floorplan_slots.items @> jsonb_build_array(jsonb_build_object('inboundTagId',v_tag.id))
      then public.rm_floorplan_slots.items else public.rm_floorplan_slots.items || excluded.items end,
      updated_at=clock_timestamp()
  returning updated_at into v_slot_updated;
  return jsonb_build_object('tag',to_jsonb(v_tag),'slot_updated_at',v_slot_updated);
end;
$$;
