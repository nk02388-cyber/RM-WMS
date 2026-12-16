const DB_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CLIENT_KEY = 'sb_publishable_frTE82lJWNG5YUPaKKx25Q_nr7qlKyY';
const FIXED_ORIGINS = new Set([
  'https://bcl-wms.vercel.app',
  'https://nk02388-cyber.github.io',
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function allowedOrigin(origin: string) {
  return FIXED_ORIGINS.has(origin) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function json(data: unknown, status = 200, cors: Record<string, string> = {}) {
  return Response.json(data, { status, headers: cors });
}

function clean(value: unknown, max: number, required = false) {
  const text = String(value ?? '').trim();
  if ((required && !text) || text.length > max) throw new Error('ข้อมูลรับเข้าไม่ครบหรือยาวเกินกำหนด');
  return text;
}

async function db(path: string, init: RequestInit = {}) {
  const response = await fetch(`${DB_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      authorization: `Bearer ${SERVICE_KEY}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error('ระบบฐานข้อมูลไม่สามารถทำรายการได้');
  return body;
}

Deno.serve(async request => {
  const origin = request.headers.get('origin') || '';
  if (!allowedOrigin(origin)) return new Response('Forbidden', { status: 403 });
  const cors = {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-max-age': '86400',
    'vary': 'Origin',
  };
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, cors);
  if (!SERVICE_KEY) return json({ error: 'ระบบฐานข้อมูลยังตั้งค่าไม่ครบ' }, 503, cors);
  if (request.headers.get('apikey') !== CLIENT_KEY) return json({ error: 'API key ไม่ถูกต้อง' }, 401, cors);
  const length = Number(request.headers.get('content-length') || 0);
  if (length > 1_000_000) return json({ error: 'ข้อมูลมีขนาดใหญ่เกินกำหนด' }, 413, cors);

  try {
    const body = await request.json();
    if (body?.action === 'list_data') {
      const [catalog, tags, floorplanSlots] = await Promise.all([
        db('rm_sku_catalog?select=product_code,product_name,unit,suppliers&order=product_code.asc&limit=5000'),
        db('rm_incoming_tags?select=*&order=created_at.desc&limit=5000'),
        db('rm_floorplan_slots?select=slot_id,items,updated_at&order=slot_id.asc&limit=1000'),
      ]);
      return json({ data: { catalog, tags, floorplanSlots } }, 200, cors);
    }

    if (body?.action === 'save_slot') {
      const slotId = clean(body.slotId, 40, true);
      if (!Array.isArray(body.items) || body.items.length > 200) return json({ error: 'ข้อมูลในตำแหน่งไม่ถูกต้อง' }, 400, cors);
      const items = body.items.map((item: Record<string, unknown>) => {
        const code = clean(item.code, 100, true);
        const quantity = item.qty_received == null || item.qty_received === '' ? null : Number(item.qty_received);
        if (quantity != null && (!Number.isFinite(quantity) || quantity < 0 || quantity > 999999999999.999)) throw new Error('จำนวนคงเหลือไม่ถูกต้อง');
        return {
          code, name: clean(item.name, 500), lot: clean(item.lot, 120),
          qty_received: quantity, unit: clean(item.unit, 80), supplier: clean(item.supplier, 200),
          received_date: clean(item.received_date, 10), mfg_date: clean(item.mfg_date, 10),
          expiry_date: clean(item.expiry_date, 10), shelf_life: clean(item.shelf_life, 80),
          ...(item.inboundTagId && UUID.test(String(item.inboundTagId)) ? { inboundTagId: String(item.inboundTagId) } : {}),
        };
      });
      const saved = await db('rpc/rm_save_slot', { method: 'POST', body: JSON.stringify({ p_slot_id: slotId, p_items: items, p_expected_updated_at: body.expectedUpdatedAt || null }) });
      if (saved?.conflict) return json({ error: 'ตำแหน่งนี้ถูกแก้ไขจากอีกอุปกรณ์แล้ว · โหลดหน้าใหม่ก่อนบันทึกอีกครั้ง' }, 409, cors);
      return json({ data: { slot_id: slotId, updated_at: saved?.updated_at } }, 200, cors);
    }

    if (body?.action === 'save_batch') {
      if (!Array.isArray(body.tags) || body.tags.length < 1 || body.tags.length > 100) return json({ error: 'จำนวนป้ายต่อครั้งต้องอยู่ระหว่าง 1–100 ใบ' }, 400, cors);
      const rows = body.tags.map((t: Record<string, unknown>) => {
        const id = clean(t.id, 36, true), batch = clean(t.batch, 36, true);
        if (!UUID.test(id) || !UUID.test(batch)) throw new Error('รหัสชุดรับเข้าไม่ถูกต้อง');
        const received = clean(t.received, 10, true), receivedTime = clean(t.receivedTime, 8, true);
        const mfg = clean(t.mfg, 10, true), expiry = clean(t.expiry, 10, true);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(received) || !/^\d{2}:\d{2}(:\d{2})?$/.test(receivedTime) || !/^\d{4}-\d{2}-\d{2}$/.test(mfg) || !/^\d{4}-\d{2}-\d{2}$/.test(expiry) || expiry < mfg) throw new Error('วันที่หรือเวลารับเข้าไม่ถูกต้อง');
        const qty = Number(t.qty), total = Number(t.total), index = Number(t.index), count = Number(t.count);
        if (!Number.isFinite(qty) || qty <= 0 || qty > 999999999999.999 || !Number.isFinite(total) || total <= 0 || Math.round(qty * 1000) !== qty * 1000 || !Number.isInteger(index) || !Number.isInteger(count) || index < 1 || count < index || count > 100) throw new Error('จำนวนหรือเลขพาเลตไม่ถูกต้อง');
        return {
          id, batch_id: batch, pallet_index: index, pallet_count: count,
          receiving_no: clean(t.receipt, 80, true), receiver: clean(t.receiver, 100, true), supplier_name: clean(t.supplier, 200),
          received_date: received, received_time: receivedTime.length === 5 ? `${receivedTime}:00` : receivedTime,
          product_code: clean(t.code, 100, true).toUpperCase(), product_name: clean(t.name, 500, true), lot_no: clean(t.lot, 120, true),
          pallet_qty: qty, total_qty: total, unit: clean(t.unit, 80, true), mfg_date: mfg, expiry_date: expiry,
          shelf_life: clean(t.shelf, 80, true), status: 'pending',
          created_at: typeof t.createdAt === 'string' && !Number.isNaN(Date.parse(t.createdAt)) ? t.createdAt : new Date().toISOString(),
        };
      });
      const saved = await db('rm_incoming_tags?on_conflict=id', {
        method: 'POST', headers: { prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify(rows),
      });
      return json({ data: saved }, 200, cors);
    }

    if (body?.action === 'store_tag') {
      const id = clean(body.id, 36, true);
      if (!UUID.test(id)) return json({ error: 'รหัสป้ายไม่ถูกต้อง' }, 400, cors);
      const stored = await db('rpc/rm_store_incoming_tag', {
        method: 'POST', body: JSON.stringify({
          p_tag_id: id,
          p_slot_id: clean(body.slotId, 40, true),
          p_location: clean(body.location, 40, true),
          p_storer: clean(body.storer, 100, true),
        }),
      });
      return json({ data: stored }, 200, cors);
    }

    return json({ error: 'ไม่รองรับคำสั่งนี้' }, 400, cors);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ระบบไม่สามารถทำรายการได้';
    return json({ error: message }, 400, cors);
  }
});
