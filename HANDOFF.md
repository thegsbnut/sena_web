# HANDOFF — ส่งงานระหว่าง Claude / GPT / Gemini

ใครหยุดงานก่อน (โควตาหมด, หมดเวลา) ให้เขียนทับไฟล์นี้ แล้ว commit + push ก่อนเสมอ คนที่มารับช่วงอ่านไฟล์นี้ก่อนทำอย่างอื่น
**ไฟล์นี้เก็บเฉพาะสถานะงานที่ยังไม่จบ (สั้นที่สุด ≤ ~20 บรรทัด — hook โหลดทุก session; ขั้นตอนลองยาวๆ ใส่ `docs/PENDING-TESTS.md`):** งานที่เสร็จแล้วให้ลบออก (ประวัติอยู่ใน git log) · ข้อควรรู้ถาวรอยู่ `CLAUDE.md` · งานค้างระยะยาวอยู่ `docs/BACKLOG.md` · วิธีดู production/ทดสอบ อยู่ `docs/DEV-NOTES.md`

## บน staging รอทดสอบ (branch · สิ่งที่เปลี่ยน · ขั้นตอนลองบนมือถือ/ห้องเทส)
- 2027-01-02 `feat/staging-test-tools` · เครื่องมือเทสเฉพาะ staging (หน้า `/staging-test` + `staging-login` บัญชีทดสอบ slot 1–9 + `staging-cleanup` + `staging-simulate` จำลอง Badbot ใช้ `ADMIN_KEY` ของ staging เดิม ไม่ต้องสร้าง secret เพิ่ม; prod คืน 404 เสมอ) · ลอง: 1) เปิดเว็บ prod `/staging-test` ต้องได้ 404 2) เปิด `https://sena-web-staging.thegsbnut.workers.dev/staging-test` ใส่ `ADMIN_KEY` กดเข้า `Test Admin 1` / `Test Player 2`, จำลอง `badbot` และกดล้างบัญชีทดสอบ (ดูเพิ่มใน `docs/STAGING.md`)

## งานที่ขึ้น main แล้วแต่ยังไม่ได้ลองบน LINE/มือถือจริง (ขั้นตอนลอง: `docs/PENDING-TESTS.md`)
- 2026-12-03 `claude/tender-knuth-fo17do` · จองแล้ว Badbot แจ้งในกลุ่ม + กล่องสถานะ/ปุ่มส่งอีกครั้ง
- 2026-12-02 `claude/nemesis-badge` · badge สายพิเศษ ของแสลง / Take Care / ตัวบัค / Class One Pete + แก้หัวใจ Flirt Master

## ค้างอยู่
- (ไม่มี) · งานค้างระยะยาวดู `docs/BACKLOG.md`

## สถานะเทส
- 2027-01-02 (`feat/staging-test-tools`): `npm test` 472/472 · build / format ผ่าน
