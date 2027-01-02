# SENA Court (sena_web)

ระบบจองตีแบดของก๊วน Sena และ 88 ผ่านกลุ่ม LINE: บอท Badbot (LINE OA) เปิดเมนูในกลุ่ม → เว็บผ่าน LINE LIFF เพื่อจองคิว ดูตารางจัดคู่ จ่ายบิล
ข้อความที่ผู้ใช้เห็น (เว็บ + แชต LINE) เป็นภาษาไทย

## Stack
- Cloudflare Worker (`worker.js` = entry/router) + static ใน `public/` (binding `ASSETS`), vanilla JS/CSS ไม่มี framework/bundler
- D1: `DB` (ข้อมูลหลัก), `SLIPS_DB` (รูปสลิป BLOB) · Cron `0 18 * * *` (01:00 ไทย): `scheduledBookings` + `prunePaidSlips`
- push `main` = deploy production · push `staging` = deploy `sena-web-staging` (`env.staging` ใน `wrangler.jsonc`, D1 + LINE OA แยก; var/binding ใหม่ต้องใส่ทั้งสองที่ — `docs/STAGING.md`)
- **ก่อนแก้ไฟล์/เรื่องไหน ให้อ่านหัวข้อนั้นใน `docs/MODULES.md`** (ตารางโมดูลทุกไฟล์ + ข้อควรระวังละเอียด: แท็บบิล, สลิป, AI ตรวจสลิป, วันตีพิเศษ, Team Cup, สปอนเซอร์, Leaderboard)

## ข้อตกลงสำคัญ
- ก๊วนมีสองค่า: `'sena'` (ค่าเริ่มต้น) / `'88'` ผ่าน `?club=` ข้อมูลแยกกัน (`club_state` / `club_state_88`)
- ตารางใหม่เพิ่มใน `schema.js` เท่านั้น (lazy `CREATE … IF NOT EXISTS`, `schema-cache.js` batch ต่อ isolate, `test-schema.mjs` ตรวจ; ไม่ต้องอ่าน `schema.sql`)
- JSON payload + `revision`: ทุกการเขียนเป็น optimistic concurrency (`WHERE revision=?`) ชนแล้วตอบ 409
- ทุก POST ใต้ `/api/` เช็ก Origin (ยกเว้น LINE webhook) · frontend escape ก่อนใส่ `innerHTML` (helper `html()`)
- `LINE_MEMBER_AUTH_ENABLED=true` ใน prod: ต้องล็อกอิน LINE + ผูกชื่อก่อนจอง/จ่ายบิล
- secrets (ห้าม commit): `ADMIN_KEY`, `LINE_CHANNEL_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN`; ตัวเลือก `BILL_PROMPTPAY`, `LINE_BOOKING_URL`

## คำสั่ง
```
npm test             # ทุกไฟล์ test*.mjs (D1/LINE จำลอง) ต้องผ่านก่อน push — ไฟล์เทสใหม่ต้องเพิ่มใน script test ของ package.json
npm run build        # node --check
npm run format       # รันก่อน commit (HTML/*.md ไม่จัด)
```

## ลำดับการพัฒนา (ทุก AI ทำเหมือนกัน)
`main` ล่าสุด → branch งาน → test/build ผ่าน → merge เข้า `staging` → เจ้าของลอง → เจ้าของสั่ง → merge branch งานเข้า `main`
1. **เริ่ม**: อ่าน `HANDOFF.md` → `git fetch` → branch ใหม่จาก `origin/main` (1 งาน = 1 branch, ใช้ชื่อที่เครื่องมือกำหนดถ้ามี) ห้ามแก้บน `staging`/`main` ตรงๆ
2. **ทำ**: commit เล็กๆ · `npm run format` → `npm test` → `npm run build` ผ่านก่อน push ทุกครั้ง
3. **ขึ้น staging** (ทำเองได้เมื่อ checks ผ่าน): `git checkout staging && git merge --no-ff <branch>` → push · conflict แก้ใน merge นั้น ห้าม force push `staging`
4. **ส่งให้ลอง**: `HANDOFF.md` หัวข้อ "บน staging รอทดสอบ": branch, สิ่งที่เปลี่ยน, ขั้นตอนลองบนมือถือ/ห้องเทส (กดอะไร เห็นอะไร บอทตอบอะไร) + บอกเจ้าของในแชต
5. **ขึ้น prod**: เมื่อเจ้าของสั่งเท่านั้น → merge **branch งาน** (ไม่ใช่ `staging`) เข้า `main` ล่าสุด → checks → push → ย้ายรายการใน HANDOFF ออก
6. **แก้ด่วน**: ข้าม staging ได้เมื่อเจ้าของสั่ง "แก้ด่วน" (ยังต้องผ่าน checks + เจ้าของสั่ง merge)
7. **หลัง push `main` ทุกครั้ง**: `git checkout staging && git merge --no-ff origin/main` → checks → push `staging`
- **เทส E2E ก่อนส่งงาน**: แก้เล็กๆ (ข้อความ/CSS/logic ทั่วไป) ใช้แค่ `npm test` + `npm run build` · ฟีเจอร์ใหม่หรือแก้ UI/สิทธิ์ผู้จัด-ผู้เล่น/flow จอง-บิล-Badbot ให้กดเทสจริงผ่าน `/staging-test` (บัญชีทดสอบ slot 1–9) และ `/api/line/staging-simulate` ให้ตรงจุดที่แก้ก่อนส่ง แล้วล้างบัญชีทดสอบ (`staging-cleanup`) — ดู `docs/STAGING.md`
- ลองแล้วมีปัญหา → แก้บน branch เดิม แล้ว merge เข้า staging ใหม่ · staging รก → สร้างใหม่จาก `main` + merge branch ที่รอทดสอบ (บอกเจ้าของก่อน, ต้องมี `env.staging`)
- migration ข้อมูล D1 ต้องลองบน staging ก่อน · หนึ่ง branch ทำทีละ AI
- `HANDOFF.md` = สถานะงานที่ส่งต่อ: ก่อนหยุดงานให้อัปเดต + commit + push (สั้น: ขั้นตอนลองยาวๆ ใส่ไฟล์ใน `docs/` แล้วลิงก์)
- GPT/Antigravity อ่าน `AGENTS.md` (ชี้มาที่นี่ + กฎ Antigravity) · ตัวอย่าง prompt: `docs/PROMPTS.md`

## เอกสารเพิ่มเติม
`docs/MODULES.md` (โมดูล + ข้อควรระวัง), `docs/DEV-NOTES.md` (ดู production / ทดสอบในเครื่อง / ตรวจ deploy), `docs/BACKLOG.md`, `README.md` (ตั้งค่า Cloudflare), `BOOKING.md`, `LINE-LIFF.md`, `BADBOT-REPLY.md` (ข้อความขุนเงิน / รูปการ์ด / log prod), `LINE-MENTION-AUDIT.md`
