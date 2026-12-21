# HANDOFF — ส่งงานระหว่าง Claude / GPT / Gemini

ใครหยุดงานก่อน (โควตาหมด, หมดเวลา) ให้เขียนทับไฟล์นี้ แล้ว commit + push ก่อนเสมอ คนที่มารับช่วงอ่านไฟล์นี้ก่อนทำอย่างอื่น
**ไฟล์นี้เก็บเฉพาะสถานะงานที่ยังไม่จบ (สั้นที่สุด ≤ ~20 บรรทัด — hook โหลดทุก session; ขั้นตอนลองยาวๆ ใส่ `docs/PENDING-TESTS.md`):** งานที่เสร็จแล้วให้ลบออก (ประวัติอยู่ใน git log) · ข้อควรรู้ถาวรอยู่ `CLAUDE.md` · งานค้างระยะยาวอยู่ `docs/BACKLOG.md` · วิธีดู production/ทดสอบ อยู่ `docs/DEV-NOTES.md`

## บน staging รอทดสอบ (branch · สิ่งที่เปลี่ยน · ขั้นตอนลองบนมือถือ/ห้องเทส)
- 2026-12-21 `feat/admin-health` · เทสเทียบ config `wrangler.jsonc` prod/staging + `HOLIDAY_YEARS` (`test-config-parity.mjs`) และหน้า **สุขภาพระบบและการดูแล** ใน `/admin` (`/api/admin/health`) · ขั้นตอนลอง: เปิด https://sena-web-staging.thegsbnut.workers.dev/admin → ล็อกอินผู้จัด (LINE หรือ `ADMIN_KEY`) → ตรวจการ์ด 4 ใบ (พื้นที่สลิป, AI ตรวจสลิป, สถานะบิล, ปฏิทินวันหยุด), กล่องสลิปค้าง/บิลค้าง, กด **รีเฟรช** และ **จำลองลบ (Dry-run)** แล้วเช็กตารางความพร้อม Bindings/Secrets/กลุ่ม LINE
- 2026-12-18 `feat/rename-sena-to-oneshot` · เปลี่ยนชื่อแสดงผลก๊วน Sena → OneShot (คง id `sena` + ข้อมูล/สถิติเดิม + สีเขียว) + แผนที่ OneShot (`VKBAF3V41HC4auVF9`) + คำสั่ง Badbot `oneshot`/`วันช็อต` (คง alias `sena`/`เสนา`) · ลองบน staging: เปิดหน้าจอง/บิล/Cup/คิว/LIFF ดูชื่อเป็น OneShot, สลับเป็น 88 แล้วยังเป็น 88, พิมพ์ `badbot`, `badbot list oneshot`, `badbot list sena`, `badbot help` ในห้องเทส · พร้อม merge คืนก่อนเริ่มวันอังคาร 5/01/2027 (แล้วปรับวันตีเป็นอังคารในตั้งค่าการจอง)

## งานที่ขึ้น main แล้วแต่ยังไม่ได้ลองบน LINE/มือถือจริง (ขั้นตอนลอง: `docs/PENDING-TESTS.md`)
- 2026-12-03 `claude/tender-knuth-fo17do` · จองแล้ว Badbot แจ้งในกลุ่ม + กล่องสถานะ/ปุ่มส่งอีกครั้ง
- 2026-12-02 `claude/nemesis-badge` · badge สายพิเศษ ของแสลง / Take Care / ตัวบัค / Class One Pete + แก้หัวใจ Flirt Master

## ค้างอยู่
- (ไม่มี) · งานค้างระยะยาวดู `docs/BACKLOG.md`

## สถานะเทส
- 2026-12-21 (`feat/admin-health` บน staging): `npm test` 467/467 · build / format ผ่าน
