# HANDOFF — ส่งงานระหว่าง Claude / GPT / Gemini

ใครหยุดงานก่อน (โควตาหมด, หมดเวลา) ให้เขียนทับไฟล์นี้ แล้ว commit + push ก่อนเสมอ คนที่มารับช่วงอ่านไฟล์นี้ก่อนทำอย่างอื่น
**ไฟล์นี้เก็บเฉพาะสถานะงานที่ยังไม่จบ (สั้นที่สุด ≤ ~20 บรรทัด — hook โหลดทุก session; ขั้นตอนลองยาวๆ ใส่ `docs/PENDING-TESTS.md`):** งานที่เสร็จแล้วให้ลบออก (ประวัติอยู่ใน git log) · ข้อควรรู้ถาวรอยู่ `CLAUDE.md` · งานค้างระยะยาวอยู่ `docs/BACKLOG.md` · วิธีดู production/ทดสอบ อยู่ `docs/DEV-NOTES.md`

## บน staging รอทดสอบ (branch · สิ่งที่เปลี่ยน · ขั้นตอนลองบนมือถือ/ห้องเทส)
- 2026-12-03 `feat/larger-flex-badges` · ขยาย badge บนการ์ด Flex รายชื่อ (คง 2 คอลัมน์) และการ์ดบิล จาก 20px/22px เป็น 32px (`image` จัดกึ่งกลางแนวตั้ง) · ลองในห้องเทส: พิมพ์ `badbot รายชื่อ` / `badbot รายชื่อ sena` / `badbot bill` → ตรวจว่า badge ใหญ่ขึ้นเห็นลวดลายและดาว Lv.3 ชัด อยู่กึ่งกลางแนวตั้งกับชื่อ แถว 2 คอลัมน์ไม่เพี้ยน (รวมชื่อยาว/แขก) และการ์ดบิลโชว์ badge 32px เท่ากัน

## งานที่ขึ้น main แล้วแต่ยังไม่ได้ลองบน LINE/มือถือจริง (ขั้นตอนลอง: `docs/PENDING-TESTS.md`)
- 2026-12-03 `claude/tender-knuth-fo17do` · จองแล้ว Badbot แจ้งในกลุ่ม + กล่องสถานะ/ปุ่มส่งอีกครั้ง
- 2026-12-02 `claude/nemesis-badge` · badge สายพิเศษ ของแสลง / Take Care / ตัวบัค / Class One Pete + แก้หัวใจ Flirt Master

## ค้างอยู่
- (ไม่มี) · งานค้างระยะยาวดู `docs/BACKLOG.md`

## สถานะเทส
- 2026-12-03 (main หลัง merge `feat/badge-cache-and-confirm-dialog`): `npm test` 444/444 · build / format:check ผ่าน
