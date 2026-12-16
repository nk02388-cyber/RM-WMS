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
     or jsonb_array_length(p_items) > 1000 then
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
