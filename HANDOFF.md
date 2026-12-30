# HANDOFF — ส่งงานระหว่าง Claude / GPT / Gemini

ใครหยุดงานก่อน (โควตาหมด, หมดเวลา) ให้เขียนทับไฟล์นี้ แล้ว commit + push ก่อนเสมอ คนที่มารับช่วงอ่านไฟล์นี้ก่อนทำอย่างอื่น
**ไฟล์นี้เก็บเฉพาะสถานะงานที่ยังไม่จบ (สั้นที่สุด ≤ ~20 บรรทัด — hook โหลดทุก session; ขั้นตอนลองยาวๆ ใส่ `docs/PENDING-TESTS.md`):** งานที่เสร็จแล้วให้ลบออก (ประวัติอยู่ใน git log) · ข้อควรรู้ถาวรอยู่ `CLAUDE.md` · งานค้างระยะยาวอยู่ `docs/BACKLOG.md` · วิธีดู production/ทดสอบ อยู่ `docs/DEV-NOTES.md`

## บน staging รอทดสอบ (branch · สิ่งที่เปลี่ยน · ขั้นตอนลองบนมือถือ/ห้องเทส)
- 2026-12-30 `fix/login-attempts-schema` · ย้ายตาราง `login_attempts` เข้า `schema.js` และสร้างอัตโนมัติใน `POST /api/login` แก้ 503 `no such table: login_attempts` บน DB ใหม่/staging · ทดลอง: เปิด `sena-web-staging.thegsbnut.workers.dev/admin` (หรือ `/court` → ล็อกอินผู้จัดด้วย `ADMIN_KEY`) ใส่รหัสผิด 1 ครั้งต้องขึ้น "รหัสผู้จัดไม่ถูกต้อง" (401 ไม่ใช่ 503) แล้วใส่รหัสถูกต้องล็อกอินเข้าใช้งานได้ปกติ

## งานที่ขึ้น main แล้วแต่ยังไม่ได้ลองบน LINE/มือถือจริง (ขั้นตอนลอง: `docs/PENDING-TESTS.md`)
- 2026-12-03 `claude/tender-knuth-fo17do` · จองแล้ว Badbot แจ้งในกลุ่ม + กล่องสถานะ/ปุ่มส่งอีกครั้ง
- 2026-12-02 `claude/nemesis-badge` · badge สายพิเศษ ของแสลง / Take Care / ตัวบัค / Class One Pete + แก้หัวใจ Flirt Master

## ค้างอยู่
- (ไม่มี) · งานค้างระยะยาวดู `docs/BACKLOG.md`

## สถานะเทส
- 2026-12-30 (`fix/login-attempts-schema` / staging): `npm test` 467/467 · build / format ผ่าน
