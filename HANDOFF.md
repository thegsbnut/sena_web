# HANDOFF — ส่งงานระหว่าง Claude / GPT / Gemini

ใครหยุดงานก่อน (โควตาหมด, หมดเวลา) ให้เขียนทับไฟล์นี้ แล้ว commit + push ก่อนเสมอ คนที่มารับช่วงอ่านไฟล์นี้ก่อนทำอย่างอื่น
**ไฟล์นี้เก็บเฉพาะสถานะงานที่ยังไม่จบ (สั้นที่สุด ≤ ~20 บรรทัด — hook โหลดทุก session; ขั้นตอนลองยาวๆ ใส่ `docs/PENDING-TESTS.md`):** งานที่เสร็จแล้วให้ลบออก (ประวัติอยู่ใน git log) · ข้อควรรู้ถาวรอยู่ `CLAUDE.md` · งานค้างระยะยาวอยู่ `docs/BACKLOG.md` · วิธีดู production/ทดสอบ อยู่ `docs/DEV-NOTES.md`

## บน staging รอทดสอบ (branch · สิ่งที่เปลี่ยน · ขั้นตอนลองบนมือถือ/ห้องเทส)
- 2026-12-04 `feat/pete-anime-badges` · เปลี่ยนภาพสาย Class One Pete (`pete`) เป็นอาร์ต 3 รูปจาก Drive (ขั้น 1 เรือ `Shuppatsu!` / ขั้น 2 ผลไม้ต้องสาป `Shato Shato Fruit` / ขั้น 3 มังกรสายฟ้า `One Pete`) + เอฟเฟกต์เคลื่อนไหว + PNG การ์ด LINE · เปิด staging เลือก/ดูสาย `Class One Pete` บนหน้าจองคิว/Leaderboard และการ์ดรายชื่อ LINE

## งานที่ขึ้น main แล้วแต่ยังไม่ได้ลองบน LINE/มือถือจริง (ขั้นตอนลอง: `docs/PENDING-TESTS.md`)
- 2026-12-03 `claude/tender-knuth-fo17do` · จองแล้ว Badbot แจ้งในกลุ่ม + กล่องสถานะ/ปุ่มส่งอีกครั้ง
- 2026-12-02 `claude/nemesis-badge` · badge สายพิเศษ ของแสลง / Take Care / ตัวบัค / Class One Pete + แก้หัวใจ Flirt Master

## ค้างอยู่
- (ไม่มี) · งานค้างระยะยาวดู `docs/BACKLOG.md`

## สถานะเทส
- 2026-12-04 (main หลัง merge `fix/bills-club-header-sync`): `npm test` 449/449 · build / format:check ผ่าน
