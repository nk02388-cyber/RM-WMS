# RM WMS — ระบบจัดการคลังสินค้าวัตถุดิบของ BIO-COSLAB

RM WMS เป็นระบบจัดการคลังสินค้าวัตถุดิบของ BIO-COSLAB สำหรับดูสต็อก ผังพื้นที่คลัง ค้นหา BOM รับเข้า จัดเก็บ และเบิกจ่าย ผ่าน static web app ที่เปิดได้โดยไม่ต้องล็อกอิน

**เว็บที่เผยแพร่:** [BCL WMS / RM](https://bcl-wms.vercel.app/rm-wms/) · [GitHub Pages](https://nk02388-cyber.github.io/RM-WMS/)

**ซอร์สโค้ด:** [nk02388-cyber/RM-WMS](https://github.com/nk02388-cyber/RM-WMS)

## เปิดใช้งานในเครื่อง

โปรเจกต์นี้ไม่มีขั้นตอน build สามารถเปิดผ่าน static web server ได้ทันที เช่น

```powershell
python -m http.server 8080
```

จากนั้นเปิด `http://localhost:8080/`

## Deploy

GitHub Pages เผยแพร่จากโฟลเดอร์รากของสาขา `main` โดยไม่ต้องใช้ build command เว็บ BCL WMS ส่งเส้นทาง `/rm-wms/` มายังหน้า GitHub Pages นี้ โปรเจกต์ยังมี `netlify.toml` สำหรับกรณี deploy บน Netlify

## ไฟล์หลัก

- `index.html` — หน้า dashboard และ logic ทั้งหมด
- `pk-template.css` — รูปแบบหน้าจอที่ปรับจาก PK Dashboard ให้ใช้กับข้อมูล RM
- `rm-incoming.js`, `rm-incoming-core.js`, `rm-incoming.css` — ขั้นตอน QR รับเข้า พิมพ์ป้ายพาเลต และจัดเก็บที่ดัดแปลงจาก PK WMS สำหรับ RM
- `netlify.toml` — การตั้งค่า deploy และ security headers

ดู [QR-CODE.md](QR-CODE.md) สำหรับวิธีรับเข้าและจัดเก็บด้วย QR

เมนูรับเข้าและจัดเก็บใช้ฐานข้อมูล Supabase ขององค์กร BIO-COSLAB โดยทะเบียนจาก `RM_SKU_Supplier_แยกคอลัมน์.xlsx` ถูกนำเข้าเป็น 628 SKU และเชื่อมผู้ขาย 460 รายการ ระบบโหลดทะเบียนและประวัติรับเข้าจากฐานข้อมูลร่วมกันทุกอุปกรณ์ ไม่ต้องเลือกไฟล์ Excel ซ้ำ

## หมายเหตุ

ฐานข้อมูล RM ใช้ตาราง `rm_sku_catalog`, `rm_incoming_tags` และ `rm_floorplan_slots` พร้อม Edge Function `rm-wms-gateway` สำหรับอ่าน/เขียนโดยไม่เปิด service-role key ในหน้าเว็บ ตารางเปิด RLS และไม่อนุญาตให้ anon เรียกอ่าน/เขียนโดยตรง

การทำงานของ RM gateway เป็นแบบไม่ต้องล็อกอินตามข้อกำหนดของระบบ จึงให้บริการข้อมูลทะเบียน RM ประวัติรับเข้า และตำแหน่งจัดเก็บผ่าน API สาธารณะของแอป กำหนด CORS ให้ production origins และตรวจรูปแบบข้อมูล/ขนาดรายการก่อนบันทึก

ทะเบียนรับเข้าและผังตำแหน่งที่บันทึกจากเมนูรับเข้า รวมถึงการแก้ไขตำแหน่งในผัง จะซิงค์ผ่าน Supabase ส่วนชุดข้อมูล Stock RM/BOM ที่ฝังหรืออ่านจาก Excel ในแท็บรายงานและบันทึกเบิกจ่ายยังคงใช้กลไกเดิมของแต่ละแท็บ
