# BACKLOG — งานค้าง / ข้อสังเกตที่ยังไม่แก้

ย้ายมาจาก HANDOFF.md ตรวจกับโค้ดและ production เมื่อ 2026-11-20 (ตัดข้อที่เสร็จแล้วออก: webhook กัน `webhookEventId` ซ้ำ, ตาราง `member_pictures`/`player_aliases` ไม่มีใน production แล้ว) — เจ้าของสั่งก่อนจึงค่อยทำ ทำเสร็จข้อไหนให้ลบข้อนั้น

- **ความเร็ว (วัด 2026-11-19):** Worker CPU p50 2.7ms, wall p50 127ms / p99 1.76s; `sena-db` อยู่ APAC · สลิปย้ายจาก `sena-bill-slips` (WNAM) ไป `sena-bill-slips-apac` (APAC) แล้ว 2026-11-27 (ก๊อป 53 รูปผ่าน D1 API `unhex(?)` เพราะ SQL import ติดเพดาน 100 KB/คำสั่ง) — ตัวเก่า `sena-bill-slips` ลบแล้ว 2026-11-28
- สปอนเซอร์ ค้าง: ย้ายวันไม่ใช่ db.batch, รอบปิดรับจองยังลงได้ (server)
- **ผลรีวิวที่ยังไม่แก้ (รอเจ้าของสั่ง):** เพดานบิลทั่วไป 5 ใบเป็น check-then-insert (เลี่ยงได้ด้วยยกเลิก/เปิดใหม่); `readBadgeSource` อ่าน attendance/Cup ทั้งก้อนทุก GET จอง; `validateSettings` เก็บ field แปลกจาก client; บิลของฉัน/รายการผู้จัด `LIMIT 200` ตัดเงียบ; ชื่อแขกซ้ำเทียบด้วย `toLowerCase` ไม่ NFC เหลือที่เดียว: `booking.js:822` (ที่อื่นใช้ NFC แล้ว)
- **hard code ที่ควรย้ายเข้า `clubs.js`/config:** `'sena'`/`'88'` ใน frontend และ `line-reply.js`, เขตเวลา `+7*3600000` ซ้ำ 5 ที่ (`billing.js`, `public/billing.js`, `public/billing-custom.js`, `slip-check.js`, `booking.js`), `HOLIDAY_YEARS` มีแค่ 2026–2027 (ปี 2028 ไม่มีวันหยุดโดยไม่เตือน), URL production ใน `line-reply.js`, `CUP_DAY_SINCE` กับ `ATTENDANCE_START` อยู่คนละที่
- บิลค่าข้าว เรื่องเล็ก (ยังไม่ได้ตรวจกับโค้ด): ชื่อบิลยาวในป้ายการ์ด, แถวคนออกเงินโผล่ใน "ของฉัน › จ่ายแล้ว"
- **staging กับ prod อาจต่างกันในอนาคต (ประเมิน 2026-11-30, ความเสี่ยงต่ำ — ไม่ทำ prod พังโดยตรง แค่ทำให้ลองบน staging ไม่แม่น):**
  1. `wrangler.jsonc` var/binding ใน `env.staging` ไม่สืบทอด → เพิ่มเทสเทียบชื่อสองฝั่ง (ยกเว้นที่ตั้งใจต่าง: LIFF ID, D1 id, URL, `ATTENDANCE_START`, `SLIP_STORAGE_MB`) — ทำเมื่อจะเพิ่ม var/binding ใหม่
  2. ลืม merge `main` กลับเข้า `staging` (กฎข้อ 7) → GitHub Action merge อัตโนมัติเมื่อ push `main` (ชนแล้วล้ม ไม่ force) — ทำเมื่อเริ่มกด merge PR ใน GitHub เอง/ใช้หลาย AI พร้อมกัน
  3. secrets ไม่อยู่ใน repo → เขียนรายชื่อที่ต้องมีใน `docs/STAGING.md` + เทียบชื่อผ่าน Cloudflare API (ตอนนี้ครบ: `ADMIN_KEY`, `LINE_CHANNEL_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN`)
  4. ข้อมูล staging = ภาพถ่าย prod 2026-11-28 → เก็บสคริปต์คัดลอก (ตารางตาม "ข้อมูลเริ่มต้น" ใน `docs/STAGING.md`, `booking_clubs` ตัด `sessions`/`lineChanges`) ไว้ใน `scripts/` — ทำก่อนงาน migration ข้อมูล
  5. Workers Builds: prod build command ว่าง (staging = `npm run build`) → ตั้ง prod เป็น `npm run build` ผ่าน API/dashboard
  6. LINE: LIFF สองตัว (scope/size) และ OA สองตัวตั้งแยกกัน → checklist เทียบใน `docs/STAGING.md` เมื่อแก้ตั้งค่า LINE
  - สัญญาณว่าต้องทำทั้งหมด: ลองบน staging ผ่านแต่ prod พัง
- ไอเดียยังไม่ตัดสินใจ: job พิเศษแจกในกิจกรรม, แจ้งเตือนส่วนตัวใน LINE, ดู neurons Workers AI กับสลิปจริง
- ตัดสินใจไม่ทำ: ชื่อผู้รับ, QR รวมหลายบิล, ปุ่มทวงเข้ากลุ่มอัตโนมัติ, dev-login bypass บน production, รูปโปรไฟล์ LINE (โหลด LINE SDK แล้ว LIFF ช้า — เจ้าของไม่ยอมให้ช้า), cache ไฟล์ static / Smart Placement · Worker `sena-web-next` เจ้าของขอเก็บไว้
- commit `667b1e2` บน branch `claude/intelligent-faraday-cv6766` (โหลด iframe บิลล่วงหน้า + `/api/member` พร้อมรายการบิล) — เจ้าของบอกพอแล้ว ไม่ merge หยิบมาใช้ได้ถ้าสั่ง
