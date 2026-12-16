(() => {
  const $ = id => document.getElementById(id);
  const key = 'rmIncomingTags_v1';
  const masterKey = 'rmSkuSupplierCatalog_v1';
  const CLOUD_URL = 'https://fmnwdrhnkoucojaxczbk.supabase.co/functions/v1/rm-wms-gateway';
  const CLOUD_KEY = 'sb_publishable_frTE82lJWNG5YUPaKKx25Q_nr7qlKyY';
  const esc = value => escapeHtml(value);
  const locations = Object.entries(FLOORPLAN.slots).map(([id, slot]) => ({ id, code: slot.code, zone: slot.code.split('-')[0] }));
  let tags = [], selectedTag = null, selectedLocation = null, created = [], busy = false, cloudReady = false, cloudConnecting = false, cloudRetryTimer = null;
  const slotVersions = new Map();
  let camera = null, cameraRunning = false, cameraGeneration = 0;
  function msg(id, value, error = false) { $(id).textContent = value; $(id).dataset.error = String(error); }
  async function cloud(action, data = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(CLOUD_URL, { method: 'POST', headers: { apikey: CLOUD_KEY, authorization: `Bearer ${CLOUD_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ action, ...data }), signal: controller.signal });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `Supabase ตอบกลับ ${response.status}`);
      return result.data;
    } finally {
      clearTimeout(timeout);
    }
  }
  function requireCloudConnection(statusId) {
    if (cloudReady) return true;
    const message = 'กำลังลองเชื่อมต่อ Supabase · รอสักครู่แล้วกดบันทึกอีกครั้ง';
    msg(statusId, message, true);
    if (!cloudConnecting) void initRMWmsCloud();
    return false;
  }
  let masterItems = [];
  try {
    const saved = JSON.parse(localStorage.getItem(masterKey) || '[]');
    if (Array.isArray(saved)) masterItems = saved;
  } catch (_) { msg('rmInMasterStatus', 'อ่านข้อมูลสำรองในเครื่องนี้ไม่ได้', true); }
  function saveTags(next) {
    try { localStorage.setItem(key, JSON.stringify(next)); } catch (_) {}
    tags = next;
    renderHistory();
    refreshReceiverHistory();
  }
  function fromCloudTag(row) {
    return { id: row.id, batch: row.batch_id, index: row.pallet_index, count: row.pallet_count, receipt: row.receiving_no, receiver: row.receiver, supplier: row.supplier_name || '', received: row.received_date, receivedTime: String(row.received_time || '').slice(0, 5), code: row.product_code, name: row.product_name, lot: row.lot_no, qty: Number(row.pallet_qty), total: row.total_qty == null ? '' : Number(row.total_qty), unit: row.unit, mfg: row.mfg_date, expiry: row.expiry_date, shelf: row.shelf_life, status: row.status, slotId: row.slot_id, location: row.location, storer: row.storer, storedAt: row.stored_at, createdAt: row.created_at };
  }
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    tags = Array.isArray(parsed) ? parsed.filter(row => row && RMIncoming.parseTag(RMIncoming.tagPayload(row.id))) : [];
  } catch (_) { msg('rmInReceiveStatus', 'อ่านทะเบียนป้ายในเครื่องนี้ไม่ได้ กรุณาตรวจข้อมูลก่อนรับเข้าใหม่', true); }
  // If the page closed between the inventory write and tag-status write, recover the
  // status from the inventory marker so the same pallet cannot be put away twice.
  const recovered = tags.map(tag => {
    if (tag.status !== 'pending') return tag;
    const location = Object.entries(SLOT_INVENTORY).find(([, rows]) => Array.isArray(rows) && rows.some(row => row?.inboundTagId === tag.id));
    return location ? { ...tag, status: 'stored', slotId: location[0], location: FLOORPLAN.slots[location[0]]?.code || location[0], storer: '(กู้คืนสถานะ)' } : tag;
  });
  if (recovered.some((tag, i) => tag !== tags[i])) {
    try { saveTags(recovered); } catch (_) { tags = recovered; }
  }
  const catalog = new Map();
  function rebuildCatalog() {
    catalog.clear();
    for (const item of STOCK.items || []) {
      const code = String(item?.code || '').trim().toUpperCase();
      if (code && !catalog.has(code)) catalog.set(code, { code: item.code, name: item.name || '', unit: item.unit || '', suppliers: [] });
    }
    for (const items of Object.values(SLOT_INVENTORY)) for (const item of Array.isArray(items) ? items : []) {
      const code = String(item?.code || '').trim().toUpperCase();
      if (code && !catalog.has(code)) catalog.set(code, { code: item.code, name: item.name || '', unit: item.unit || '', suppliers: [] });
    }
    for (const item of masterItems) {
      const code = String(item?.code || '').trim().toUpperCase();
      if (!code) continue;
      const existing = catalog.get(code) || {};
      catalog.set(code, {
        ...existing,
        code: String(item.code).trim(),
        name: String(item.name || existing.name || '').trim(),
        unit: String(item.unit || existing.unit || '').trim(),
        suppliers: Array.isArray(item.suppliers) ? [...new Set(item.suppliers.map(value => String(value || '').trim()).filter(Boolean))] : []
      });
    }
    $('rmInProducts').replaceChildren(...[...catalog.values()].map(item => {
      const option = document.createElement('option'); option.value = `${item.code} · ${item.name}`; option.label = `${item.code} · ${item.name}`; return option;
    }));
  }
  rebuildCatalog();
  function refreshReceiverHistory() {
    const list = $('rmInReceiverHistory');
    if (!list) return;
    const recent = [...new Set([...tags].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).map(tag => String(tag.receiver || '').trim()).filter(Boolean))].slice(0, 5);
    list.replaceChildren(...recent.map(name => new Option(name, name)));
  }
  refreshReceiverHistory();
  function setSupplierOptions(item) {
    const list = $('rmInSupplierOptions');
    list.replaceChildren(...(item?.suppliers || []).map(name => new Option(name, name)));
    const input = $('rmInSupplier');
    if (item?.suppliers?.length === 1) input.value = item.suppliers[0];
    else if (input.dataset.productCode && input.dataset.productCode !== item?.code) input.value = '';
    input.dataset.productCode = item?.code || '';
  }
  function identifyProduct() {
    const raw = $('rmInProduct').value.trim();
    const parts = raw.split('|');
    const qrCode = parts[0].trim().toUpperCase() === 'RMITEM' && parts.length === 2 ? parts[1].trim().toUpperCase() : '';
    const typed = qrCode || raw.split(' · ')[0].trim().toUpperCase();
    const item = catalog.get(typed) || [...catalog.values()].find(row => row.name.trim().toLocaleLowerCase() === raw.toLocaleLowerCase());
    $('rmInName').value = item?.name || '';
    if (item) { $('rmInProduct').value = item.code; $('rmInUnit').value = item.unit; setSupplierOptions(item); }
    return item || null;
  }
  if (masterItems.length) msg('rmInMasterStatus', `มีข้อมูลสำรอง SKU ${masterItems.length.toLocaleString('th-TH')} รหัส · กำลังเชื่อมฐานข้อมูล`);
  $('rmInProduct').addEventListener('change', identifyProduct);
  $('rmInProduct').addEventListener('input', () => { $('rmInName').value = ''; setSupplierOptions(null); });
  $('rmInDate').value = new Date().toLocaleDateString('en-CA');
  function allocation(reset = false) {
    const total = $('rmInQty').value, count = Number($('rmInCount').value);
    const values = RMIncoming.distributeQuantity(total, count), box = $('rmInAllocation');
    if (!values) { box.textContent = 'กรอกจำนวนรวมและจำนวนพาเลต 1–100 ให้ถูกต้อง'; return; }
    const existing = [...box.querySelectorAll('[data-pallet-qty]')];
    if (reset || existing.length !== count) box.innerHTML = `<b>จำนวนต่อพาเลต (ปรับได้ แต่ยอดรวมต้องตรง)</b><div class="rm-incoming-allocation">${values.map((qty, i) => `<label>พาเลต ${i + 1}/${count}<input data-pallet-qty="${i}" type="number" min="0.001" step="0.001" required value="${qty}"></label>`).join('')}</div><p id="rmInAllocationStatus"></p>`;
    const actual = [...box.querySelectorAll('[data-pallet-qty]')].map(el => el.value);
    const ok = RMIncoming.validAllocation(total, actual);
    $('rmInAllocationStatus').textContent = `${ok ? '✓ ยอดตรง' : 'ยอดรวมไม่ตรง'} · ${actual.reduce((sum, value) => sum + (Number(value) || 0), 0).toLocaleString('th-TH', { maximumFractionDigits: 3 })} / ${Number(total).toLocaleString('th-TH', { maximumFractionDigits: 3 })} ${$('rmInUnit').value}`;
    $('rmInAllocationStatus').dataset.error = String(!ok);
  }
  $('rmInQty').addEventListener('input', () => allocation(true));
  $('rmInCount').addEventListener('input', () => allocation(true));
  $('rmInUnit').addEventListener('input', () => allocation());
  $('rmInAllocation').addEventListener('input', event => { if (event.target.matches('[data-pallet-qty]')) allocation(); });
  function view(name) {
    for (const section of ['receive', 'putaway', 'history']) $('rmIncoming' + nameOf(section)).hidden = section !== name;
    for (const button of document.querySelectorAll('[data-incoming-view]')) {
      const active = button.dataset.incomingView === name;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    stopCamera();
  }
  function nameOf(value) { return value.charAt(0).toUpperCase() + value.slice(1); }
  document.querySelectorAll('[data-incoming-view]').forEach(button => button.addEventListener('click', () => view(button.dataset.incomingView)));
  $('rmInGoPutaway').addEventListener('click', () => view('putaway'));
  function renderHistory() {
    const pending = tags.filter(tag => tag.status === 'pending').length;
    $('tabBadgeIncoming').textContent = pending;
    $('rmInHistorySummary').textContent = `${tags.length} ป้ายรับเข้า · รอจัดเก็บ ${pending} ป้าย`;
    $('rmInHistoryList').innerHTML = tags.length ? [...tags].reverse().slice(0, 100).map(tag => `<article class="rm-incoming-record"><strong>${esc(tag.receipt)} · ${tag.index}/${tag.count}</strong><span>${tag.status === 'stored' ? 'จัดเก็บแล้ว' : 'รอจัดเก็บ'}</span><br>${esc(tag.code)} · ${esc(tag.name)} · ${esc(tag.qty)} ${esc(tag.unit)} · Lot ${esc(tag.lot)}<br>ผู้ขาย ${esc(tag.supplier || '—')}<br>${tag.status === 'stored' ? `ตำแหน่ง ${esc(tag.location || '')} · ผู้จัดเก็บ ${esc(tag.storer || '')}` : 'ยังไม่มีตำแหน่ง'}<div>${tag.status === 'pending' ? `<button type="button" data-select-tag="${esc(tag.id)}">เลือกจัดเก็บ</button>` : ''}<button type="button" data-print-tag="${esc(tag.id)}">พิมพ์ป้าย</button></div></article>`).join('') : 'ยังไม่มีป้ายรับเข้า';
  }
  renderHistory();
  $('rmIncomingForm').addEventListener('submit', async event => {
    event.preventDefault(); if (busy) return;
    if (!requireCloudConnection('rmInReceiveStatus')) return;
    const product = identifyProduct(), count = Number($('rmInCount').value);
    const amounts = [...document.querySelectorAll('#rmInAllocation [data-pallet-qty]')].map(el => el.value);
    if (!product) { msg('rmInReceiveStatus', 'ไม่พบรหัสวัตถุดิบแบบตรงตัวในข้อมูล RM', true); return; }
    if (!$('rmInMfg').value || !$('rmInExpiry').value || !$('rmInShelf').value.trim()) { msg('rmInReceiveStatus', 'กรอกวันที่ผลิต วันหมดอายุ และอายุวัตถุดิบให้ครบ', true); return; }
    if (!RMIncoming.validAllocation($('rmInQty').value, amounts) || amounts.length !== count) { msg('rmInReceiveStatus', 'ยอดต่อพาเลตไม่ตรงกับจำนวนรวม', true); return; }
    if ($('rmInMfg').value && $('rmInExpiry').value && $('rmInExpiry').value < $('rmInMfg').value) { msg('rmInReceiveStatus', 'วันหมดอายุต้องไม่ก่อนวันที่ผลิต', true); return; }
    if (!window.isSecureContext || !crypto.randomUUID) { msg('rmInReceiveStatus', 'การสร้างป้ายต้องเปิดเว็บผ่าน HTTPS หรือ localhost', true); return; }
    const receipt = $('rmInReceipt').value.trim(), receiver = $('rmInReceiver').value.trim(), lot = $('rmInLot').value.trim(), unit = $('rmInUnit').value.trim();
    if (!receipt || !receiver || !lot || !unit) { msg('rmInReceiveStatus', 'กรอกเลขที่รับเข้า ผู้รับเข้า Lot และหน่วยให้ครบ', true); return; }
    const batch = crypto.randomUUID(), now = new Date().toISOString();
    const batchTags = amounts.map((amount, index) => ({ id: crypto.randomUUID(), batch, index: index + 1, count, receipt, receiver, supplier: $('rmInSupplier').value.trim(), received: $('rmInDate').value, receivedTime: $('rmInTime').value, code: product.code, name: product.name, lot, qty: Number(amount), total: Number($('rmInQty').value), unit, mfg: $('rmInMfg').value, expiry: $('rmInExpiry').value, shelf: $('rmInShelf').value.trim(), status: 'pending', createdAt: now }));
    busy = true;
    try {
      await cloud('save_batch', { tags: batchTags });
      saveTags([...tags, ...batchTags]); created = batchTags;
      $('rmInCreated').hidden = false;
      msg('rmInReceiveStatus', `บันทึกรับเข้า ${receipt} ลง Supabase แล้ว · สร้างป้าย ${count} ใบ · ยังไม่เพิ่มยอดในผังคลัง`);
      $('rmInProduct').value = ''; $('rmInName').value = ''; $('rmInQty').value = ''; $('rmInLot').value = ''; $('rmInCount').value = '1';
      $('rmInAllocation').replaceChildren();
    } catch (error) { if (typeof setCloudSyncBadge === 'function') setCloudSyncBadge('error'); msg('rmInReceiveStatus', 'บันทึกทะเบียนป้ายลง Supabase ไม่สำเร็จ: ' + error.message, true); }
    finally { busy = false; }
  });
  function updatePutaway() {
    const tag = selectedTag;
    $('rmInPutawaySummary').innerHTML = tag ? `<b>${tag.status === 'pending' ? '✓ พบป้ายพาเลต' : 'ป้ายนี้จัดเก็บแล้ว'} · ${esc(tag.receipt)} · ${tag.index}/${tag.count}</b><br>${esc(tag.code)} · ${esc(tag.name)} · ${esc(tag.qty)} ${esc(tag.unit)} · Lot ${esc(tag.lot)}<br>ผู้ขาย ${esc(tag.supplier || '—')}<br>${selectedLocation ? `✓ ตำแหน่ง ${esc(selectedLocation.code)}` : '○ รอระบุตำแหน่ง'}` : `○ รอสแกนป้ายพาเลต<br>${selectedLocation ? `✓ ตำแหน่ง ${esc(selectedLocation.code)}` : '○ รอระบุตำแหน่ง'}`;
    $('rmInConfirm').disabled = busy || tag?.status !== 'pending' || !selectedLocation || !$('rmInStorer').value.trim();
  }
  function selectTag(raw) {
    const id = RMIncoming.parseTag(raw), tag = tags.find(row => row.id === id);
    if (!tag) { selectedTag = null; updatePutaway(); msg('rmInPutawayStatus', id ? 'ไม่พบป้ายในทะเบียนเครื่องนี้' : 'QR ป้ายพาเลตไม่ถูกต้อง ต้องเป็น RMTAG', true); return; }
    if (selectedTag && selectedTag.id !== tag.id) { selectedLocation = null; $('rmInLocation').value = ''; $('rmInZone').value = ''; populateSlots(); }
    selectedTag = tag; $('rmInTag').value = RMIncoming.tagPayload(tag.id); updatePutaway();
    msg('rmInPutawayStatus', tag.status === 'pending' ? 'อ่านป้ายแล้ว · สแกนหรือเลือกตำแหน่งจัดเก็บ' : `ป้ายนี้จัดเก็บแล้วที่ ${tag.location || 'ตำแหน่งเดิม'}`, tag.status !== 'pending');
  }
  function populateSlots() {
    const zone = $('rmInZone').value;
    $('rmInSlot').innerHTML = `<option value="">เลือกตำแหน่ง</option>${locations.filter(loc => loc.zone === zone).map(loc => `<option value="${esc(loc.id)}">${esc(loc.code)}</option>`).join('')}`;
  }
  for (const zone of [...new Set(locations.map(loc => loc.zone))].sort((a, b) => a.localeCompare(b, 'th', { numeric: true }))) $('rmInZone').add(new Option(`โซน ${zone}`, zone));
  function selectLocation(raw) {
    const match = RMQR.resolveScan(raw, locations.map(loc => ({ slotId: loc.id, ...loc })), []);
    selectedLocation = match.kind === 'location' ? locations.find(loc => loc.id === match.location.slotId) : null;
    $('rmInZone').value = selectedLocation?.zone || ''; populateSlots(); $('rmInSlot').value = selectedLocation?.id || '';
    if (selectedLocation) { $('rmInLocation').value = RMQR.locationPayload(selectedLocation.zone, selectedLocation.code); msg('rmInPutawayStatus', `เลือกตำแหน่ง ${selectedLocation.code} · ตรวจข้อมูลแล้วกดยืนยัน`); }
    else msg('rmInPutawayStatus', 'ไม่พบตำแหน่ง RM แบบตรงตัวในผัง', true);
    updatePutaway();
  }
  $('rmInTag').addEventListener('change', event => selectTag(event.target.value));
  $('rmInTag').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); selectTag(event.target.value); } });
  $('rmInLocation').addEventListener('change', event => selectLocation(event.target.value));
  $('rmInLocation').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); selectLocation(event.target.value); } });
  $('rmInZone').addEventListener('change', () => { selectedLocation = null; $('rmInLocation').value = ''; populateSlots(); updatePutaway(); });
  $('rmInSlot').addEventListener('change', () => { const loc = locations.find(row => row.id === $('rmInSlot').value); if (loc) selectLocation(RMQR.locationPayload(loc.zone, loc.code)); else { selectedLocation = null; updatePutaway(); } });
  $('rmInStorer').addEventListener('input', updatePutaway);
  $('rmInConfirm').addEventListener('click', async () => {
    if (busy || !selectedTag || selectedTag.status !== 'pending' || !selectedLocation || !$('rmInStorer').value.trim()) return;
    const tag = tags.find(row => row.id === selectedTag.id), loc = selectedLocation;
    if (!tag || tag.status !== 'pending' || !FLOORPLAN.slots[loc.id]) { msg('rmInPutawayStatus', 'ป้ายหรือตำแหน่งไม่พร้อม กรุณาตรวจอีกครั้ง', true); return; }
    if (!requireCloudConnection('rmInPutawayStatus')) return;
    busy = true; updatePutaway();
    const oldRows = Array.isArray(SLOT_INVENTORY[loc.id]) ? SLOT_INVENTORY[loc.id] : [];
    const item = { code: tag.code, name: tag.name, supplier: tag.supplier || '', lot: tag.lot, qty_received: tag.qty, unit: tag.unit, received_date: tag.received, mfg_date: tag.mfg, shelf_life: tag.shelf, expiry_date: tag.expiry, inboundTagId: tag.id };
    try {
      if (Object.values(SLOT_INVENTORY).some(rows => Array.isArray(rows) && rows.some(row => row?.inboundTagId === tag.id))) throw new Error('พบรายการจากป้ายนี้ในผังแล้ว กรุณาตรวจสอบก่อนทำซ้ำ');
      const stored = await cloud('store_tag', { id: tag.id, slotId: loc.id, location: loc.code, storer: $('rmInStorer').value.trim() });
      const savedTag = fromCloudTag(stored.tag);
      slotVersions.set(loc.id, stored.slot_updated_at);
      SLOT_INVENTORY[loc.id] = [...oldRows, item];
      try { localStorage.setItem(INVENTORY_KEY, JSON.stringify(SLOT_INVENTORY)); } catch (_) {}
      saveTags(tags.map(row => row.id === tag.id ? savedTag : row));
      if (typeof renderAreaItemsTable === 'function') renderAreaItemsTable();
      if (typeof refreshZoomSlotStates === 'function') refreshZoomSlotStates();
      if (typeof renderReceivingDailyReport === 'function') renderReceivingDailyReport();
      if (typeof renderStockDiffReport === 'function') renderStockDiffReport();
      msg('rmInPutawayStatus', `จัดเก็บ ${tag.code} ${tag.qty} ${tag.unit} ที่ ${loc.code} แล้ว · บันทึกลง Supabase`);
      selectedTag = null; selectedLocation = null; $('rmInTag').value = ''; $('rmInLocation').value = ''; $('rmInZone').value = ''; populateSlots();
    } catch (error) { if (typeof setCloudSyncBadge === 'function') setCloudSyncBadge('error'); msg('rmInPutawayStatus', 'บันทึกจัดเก็บไม่สำเร็จ: ' + error.message, true); }
    finally { busy = false; updatePutaway(); }
  });
  function printTags(rows) {
    if (!rows.length || typeof qrcode !== 'function') { msg('rmInReceiveStatus', 'สร้าง QR ไม่ได้', true); return; }
    const page = window.open('', '_blank');
    if (!page) { msg('rmInReceiveStatus', 'เบราว์เซอร์ปิดกั้นหน้าพิมพ์ กรุณาอนุญาตป๊อปอัป', true); return; }
    page.opener = null;
    const label = tag => { const qr = qrcode(0, 'M'); qr.addData(RMIncoming.tagPayload(tag.id)); qr.make(); return `<article class="tag"><header><b>FM-ST-019 ใบกำกับสินค้าและวัตถุดิบ</b><strong>${tag.index}/${tag.count}</strong></header><p>Receiving No.: <b>${esc(tag.receipt)}</b></p><p>Supplier: ${esc(tag.supplier || '—')}</p><p>Product Code: <b>${esc(tag.code)}</b></p><p><b>Product Name: ${esc(tag.name)}</b></p><p>Lot: ${esc(tag.lot)}</p><p>จำนวนรวม: ${esc(tag.total)} ${esc(tag.unit)} · ${esc(tag.qty)} พาเลต</p><p>จำนวนในพาเลต: <b>${esc(tag.qty)} ${esc(tag.unit)}</b></p><p>วันที่รับ: ${esc(tag.received)} · เวลารับเข้า: ${esc(tag.receivedTime || '—')} · ผลิต: ${esc(tag.mfg || '—')} · หมดอายุ: ${esc(tag.expiry || '—')}</p><div class="qr">${qr.createSvgTag(3, 1)}<small>${esc(RMIncoming.tagPayload(tag.id))}</small></div></article>`; };
    const sheets = rows.map(tag => `<section class="sheet">${label(tag).repeat(4)}</section>`).join('');
    const printStyles = `
      @page { size: A4 landscape; margin: 10mm; }
      * { box-sizing: border-box; }
      html, body { width: 277mm; margin: 0; padding: 0; }
      body { font: 9pt Tahoma, "Noto Sans Thai", sans-serif; color: #111; }
      .sheet {
        width: 277mm; height: 190mm; margin: 0;
        display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
        grid-template-rows: repeat(2, minmax(0, 1fr)); gap: 4mm;
        break-inside: avoid; page-break-inside: avoid;
        break-after: page; page-break-after: always;
      }
      .sheet:last-child { break-after: auto; page-break-after: auto; }
      .tag {
        min-width: 0; min-height: 0; margin: 0; padding: 3mm;
        border: 1.5px solid #111; overflow: hidden; overflow-wrap: anywhere;
        break-inside: avoid; page-break-inside: avoid;
      }
      .tag header { display: flex; justify-content: space-between; border-bottom: 1px solid #555; }
      .tag header strong { font-size: 16pt; }
      .tag p { margin: 2mm 0; }
      .qr { text-align: center; margin-top: 2mm; }
      .qr svg { display: block; width: 20mm; height: 20mm; margin: 0 auto; }
      .qr small { display: block; font-size: 6pt; }
      @media print { html, body { margin: 0; } .sheet { height: 190mm; } }
    `;
    page.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>FM-ST-019 RM · ${esc(rows[0].receipt)}</title><style>${printStyles}</style></head><body>${sheets}</body></html>`);
    page.document.close(); page.focus(); page.print();
  }
  $('rmInPrintCreated').addEventListener('click', () => printTags(created));
  $('rmInHistoryList').addEventListener('click', event => {
    const select = event.target.closest('[data-select-tag]'), print = event.target.closest('[data-print-tag]');
    if (select) { view('putaway'); selectTag(RMIncoming.tagPayload(select.dataset.selectTag)); }
    if (print) { const tag = tags.find(row => row.id === print.dataset.printTag); if (tag) printTags([tag]); }
  });
  async function stopCamera() {
    cameraGeneration++; const active = camera, running = cameraRunning; camera = null; cameraRunning = false;
    if (active && running) try { await active.stop(); } catch (_) {}
    if (active) try { active.clear(); } catch (_) {}
    $('rmInCamera').hidden = true; $('rmInCamera').replaceChildren(); $('rmInCameraStop').hidden = true;
  }
  async function startCamera(target) {
    if (camera) await stopCamera();
    if (typeof Html5Qrcode === 'undefined' || !window.isSecureContext) { msg('rmInPutawayStatus', 'กล้องต้องเปิดผ่าน HTTPS หรือ localhost และอนุญาตสิทธิ์กล้อง', true); return; }
    const generation = ++cameraGeneration, reader = new Html5Qrcode('rmInCamera'); camera = reader; $('rmInCamera').hidden = false;
    try {
      await reader.start({ facingMode: 'environment' }, { fps: 8, qrbox: 230 }, decoded => { if (target === 'tag') selectTag(decoded); else selectLocation(decoded); stopCamera(); }, () => {});
      if (generation !== cameraGeneration) { try { await reader.stop(); } catch (_) {} try { reader.clear(); } catch (_) {} return; }
      cameraRunning = true; $('rmInCameraStop').hidden = false;
    } catch (_) { if (generation === cameraGeneration) { await stopCamera(); msg('rmInPutawayStatus', 'เปิดกล้องไม่ได้ ใช้เครื่องอ่านหรือพิมพ์รหัสแทนได้', true); } }
  }
  $('rmInTagCamera').addEventListener('click', () => startCamera('tag'));
  $('rmInLocationCamera').addEventListener('click', () => startCamera('location'));
  $('rmInCameraStop').addEventListener('click', stopCamera);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); });
  $('tabs').addEventListener('click', event => { if (event.target.closest('.tab-btn')?.dataset.tab !== 'incoming') stopCamera(); });
  async function initRMWmsCloud() {
    if (cloudReady || cloudConnecting) return;
    cloudConnecting = true;
    if (cloudRetryTimer) { clearTimeout(cloudRetryTimer); cloudRetryTimer = null; }
    if (typeof setCloudSyncBadge === 'function') setCloudSyncBadge('connecting');
    try {
      let data = await cloud('list_data');
      const migrationIssues = new Map();
      const remoteSlotIds = new Set(data.floorplanSlots.map(row => row.slot_id));
      const localSlots = Object.entries(SLOT_INVENTORY).filter(([, items]) => Array.isArray(items) && items.length);
      for (const [slotId, items] of localSlots) {
        if (!remoteSlotIds.has(slotId)) {
          try { await cloud('save_slot', { slotId, items, expectedUpdatedAt: null }); }
          catch (error) { migrationIssues.set(`slot:${slotId}`, `ผังตำแหน่ง ${slotId}: ${error.message}`); }
        }
      }
      if (localSlots.some(([slotId]) => !remoteSlotIds.has(slotId))) data = await cloud('list_data');
      const remoteIds = new Set(data.tags.map(row => row.id));
      const legacyTags = tags.filter(row => !remoteIds.has(row.id));
      for (let offset = 0; offset < legacyTags.length; offset += 100) {
        const batch = legacyTags.slice(offset, offset + 100);
        try { await cloud('save_batch', { tags: batch, legacy: true }); }
        catch (error) {
          for (const row of batch) migrationIssues.set(`tag:${row.id}`, `ป้าย ${row.receipt || row.id}: ${error.message}`);
          continue;
        }
        for (const row of batch.filter(tag => tag.status === 'stored' && tag.slotId && tag.location && tag.storer)) {
          try { await cloud('store_tag', { id: row.id, slotId: row.slotId, location: row.location, storer: row.storer }); }
          catch (error) { migrationIssues.set(`tag:${row.id}`, `สถานะจัดเก็บป้าย ${row.receipt || row.id}: ${error.message}`); }
        }
      }
      if (legacyTags.length) data = await cloud('list_data');
      masterItems = data.catalog.map(row => ({ code: row.product_code, name: row.product_name, unit: row.unit, suppliers: row.suppliers || [] }));
      try { localStorage.setItem(masterKey, JSON.stringify(masterItems)); } catch (_) {}
      const visibleTags = new Map(data.tags.map(row => [row.id, fromCloudTag(row)]));
      for (const row of tags) if (!data.tags.some(saved => saved.id === row.id) || migrationIssues.has(`tag:${row.id}`)) visibleTags.set(row.id, row);
      tags = [...visibleTags.values()].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
      try { localStorage.setItem(key, JSON.stringify(tags)); } catch (_) {}
      for (const row of data.floorplanSlots) {
        slotVersions.set(row.slot_id, row.updated_at);
        if (FLOORPLAN.slots[row.slot_id] && Array.isArray(row.items)) SLOT_INVENTORY[row.slot_id] = row.items;
      }
      try { localStorage.setItem(INVENTORY_KEY, JSON.stringify(SLOT_INVENTORY)); } catch (_) {}
      cloudReady = true;
      if (typeof setCloudSyncBadge === 'function') setCloudSyncBadge('online');
      rebuildCatalog(); renderHistory(); refreshReceiverHistory();
      if (migrationIssues.size) {
        const details = [...migrationIssues.values()].slice(0, 3).join(' · ');
        msg('rmInMasterStatus', `เชื่อม Supabase แล้ว · ย้ายข้อมูลเดิมไม่ครบ ${migrationIssues.size} รายการ: ${details}`, true);
        msg('rmInReceiveStatus', 'เชื่อมฐานข้อมูลแล้ว · รายการรับเข้าใหม่บันทึกลง Supabase ส่วนข้อมูลเดิมที่แสดงข้อผิดพลาดยังเก็บไว้ในเครื่องนี้', true);
      } else {
        msg('rmInMasterStatus', `เชื่อม Supabase แล้ว · ทะเบียน ${masterItems.length.toLocaleString('th-TH')} SKU · ประวัติรับเข้า ${tags.length.toLocaleString('th-TH')} ป้าย`);
        msg('rmInReceiveStatus', 'ข้อมูลทะเบียน SKU และประวัติรับเข้าซิงค์กับ Supabase แล้ว');
      }
      if (typeof renderAreaItemsTable === 'function') renderAreaItemsTable();
      if (typeof refreshZoomSlotStates === 'function') refreshZoomSlotStates();
      if (typeof renderReceivingDailyReport === 'function') renderReceivingDailyReport();
      if (typeof renderStockDiffReport === 'function') renderStockDiffReport();
    } catch (error) {
      cloudReady = false;
      if (typeof setCloudSyncBadge === 'function') setCloudSyncBadge('offline');
      msg('rmInMasterStatus', `เชื่อม Supabase ไม่สำเร็จ: ${error.message}`, true);
      msg('rmInReceiveStatus', 'ยังเชื่อมต่อ Supabase ไม่ได้ · ระบบจะลองใหม่เมื่อมีอินเทอร์เน็ต', true);
      cloudRetryTimer = setTimeout(() => {
        cloudRetryTimer = null;
        if (!document.hidden) void initRMWmsCloud();
      }, 30_000);
    } finally {
      cloudConnecting = false;
    }
  }
  const slotWriteTimers = new Map();
  window.RMWmsCloud = {
    syncSlot(slotId, items) {
      clearTimeout(slotWriteTimers.get(slotId));
      slotWriteTimers.set(slotId, setTimeout(async () => {
        try {
          const result = await cloud('save_slot', { slotId, items, expectedUpdatedAt: slotVersions.get(slotId) || null });
          slotVersions.set(slotId, result.updated_at);
        }
        catch (error) { msg('rmInMasterStatus', `ซิงค์ตำแหน่ง ${slotId} ไม่สำเร็จ: ${error.message}`, true); if (typeof setCloudSyncBadge === 'function') setCloudSyncBadge('error'); }
      }, 200));
    }
  };
  window.addEventListener('online', () => { if (!cloudReady) void initRMWmsCloud(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !cloudReady) void initRMWmsCloud();
  });
  initRMWmsCloud();
})();
