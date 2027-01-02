# STAGING — เว็บทดสอบก่อนขึ้น production

| | production | staging |
|---|---|---|
| Worker | `sena-web` | `sena-web-staging` |
| URL | https://sena-web.thegsbnut.workers.dev | https://sena-web-staging.thegsbnut.workers.dev |
| branch ที่ deploy | `main` | `staging` |
| deploy command | `npx wrangler deploy` | `npx wrangler deploy --env staging` |
| D1 | `sena-db`, `sena-bill-slips-apac` | `sena-db-staging`, `sena-bill-slips-staging` |
| LINE OA (Badbot) | OA จริง กลุ่มจริง | OA ทดสอบ กลุ่มทดสอบ |
| LIFF | `2012537788-9E2msitp` | LIFF ตัวที่สอง (channel Login เดิม `2012537788`) |

ค่าทั้งหมดของ staging อยู่ใน `env.staging` ของ `wrangler.jsonc` (ไม่สืบทอดจากด้านบน — เพิ่ม var/binding ใหม่ต้องใส่ทั้งสองที่)

## ขั้นตอนทำงาน
```
branch งาน → merge เข้า staging → ลองบนมือถือ/กลุ่ม LINE ทดสอบ → เจ้าของสั่ง merge เข้า main
```
- งานแก้ข้อความ/CSS เล็กๆ ข้าม staging ได้
- `staging` เป็น branch ทดสอบ: reset ให้ตรง `main` ได้เมื่อไม่มีงานค้างลองอยู่ — ห้ามให้ `staging` ไม่มี `env.staging` ใน `wrangler.jsonc` (ไม่งั้น `wrangler deploy --env staging` ถอยไปใช้ config prod แล้ว deploy ทับ `sena-web`)

## ข้อมูลเริ่มต้น (คัดลอกจาก production 2026-11-28)
คัดลอกแค่: `club_state`, `club_state_88` (รายชื่อผู้เล่น), `booking_clubs` (เฉพาะตั้งค่า — ไม่มีรอบ/คนลงชื่อ, รอบสร้างใหม่เอง), `member_links` + `member_admins` (ล็อกอิน LINE แล้วเห็นชื่อตัวเอง/สิทธิ์ผู้จัดเลย — LIFF อยู่ channel Login เดียวกัน userId จึงตรงกัน), `player_jobs`, `player_job_grants`, `cup_name_ids`, `billing_settings`
ไม่คัดลอก: บิล, สลิป, ประวัติ Cup/Leaderboard, backup, กลุ่ม LINE, session, `session_signing`, พร้อมเพย์ส่วนตัว, โปรไฟล์ LINE
ข้อมูลนี้มีชื่อและ LINE userId ของสมาชิก — ห้ามส่งออกนอกบัญชี Cloudflare

## ตั้งค่าครั้งแรก (เจ้าของทำใน dashboard)
1. **Workers Builds** (ทำแล้ว 2026-11-29 ผ่าน API: trigger `sena-web-staging` ใช้ repo connection + build token เดียวกับ prod): Cloudflare → Workers & Pages → Create → Import a repository → `thegsbnut/sena_web`
   - Project/Worker name: `sena-web-staging` (ต้องตรงกับ `env.staging.name`)
   - Production branch: `staging`
   - Build command: `npm run build` · Deploy command: `npx wrangler deploy --env staging`
   - Worker `sena-web` (prod) ต้อง build เฉพาะ `main` (ปิด "builds for non-production branches") — ถ้าเปิด push `staging`/branch อื่นจะอัป preview version ของ prod ที่ใช้ D1 จริง + token Badbot จริง · เช็กแล้ว 2026-11-29: ปิดอยู่ (trigger มีแค่ `main`) ห้ามเปิด
2. **OA ทดสอบ**: LINE Developers → provider เดิม → Create channel → Messaging API (เช่นชื่อ "Badbot Test")
   - Webhook URL: `https://sena-web-staging.thegsbnut.workers.dev/api/line/webhook` → Use webhook ON
   - ปิด Auto-reply / Greeting ใน LINE Official Account Manager · เปิด "Allow bot to join group chats"
3. **Secrets ของ `sena-web-staging`** (Settings → Variables and Secrets): `ADMIN_KEY` (ตั้งใหม่ ไม่ต้องตรง prod), `LINE_CHANNEL_SECRET` และ `LINE_CHANNEL_ACCESS_TOKEN` **ของ OA ทดสอบ** (ห้ามใช้ของ OA จริง)
4. **LIFF ตัวที่สอง**: LINE Login channel `2012537788` → LIFF → Add
   - Endpoint URL: path เดียวกับ LIFF ของ prod แต่โดเมน staging (เช่น `https://sena-web-staging.thegsbnut.workers.dev/liff.html`)
   - Size Full · scope `openid`, `profile`, `chat_message.write`
   - ได้ LIFF ID มาแล้วใส่ที่ `env.staging.vars.LINE_LIFF_ID` ใน `wrangler.jsonc` แล้ว push `staging` (ก่อนใส่ ล็อกอิน LINE บน staging ยังไม่ได้)
5. **กลุ่มทดสอบ**: สร้างกลุ่ม LINE กับเพื่อน → เชิญ OA ทดสอบ → เปิดเว็บ staging เข้าโหมดผู้จัด (`ADMIN_KEY` ของ staging หรือบัญชี LINE ที่เป็นผู้จัด) → หน้าจองคิว ปุ่ม `สร้างคำสั่งเชื่อมกลุ่ม` → วางคำสั่ง `/badbot <code>` ในกลุ่มทดสอบภายใน 10 นาที (ทำทั้ง Sena และ `?club=88` ได้ห้องเดียวกัน)

## แยกหน้าตา staging กับ prod
`public/env-badge.js` (โหลดใน `<head>` ทุกหน้า) ดูชื่อโดเมน: มีคำว่า `staging` → แถบส้ม `🧪 STAGING · เว็บทดสอบ` บนสุด (ดันเนื้อหาลง 20px), 🧪 หน้าชื่อแท็บ, theme-color ส้ม · prod ไม่เปลี่ยนอะไร · หน้า HTML ใหม่ต้องใส่ script นี้ด้วย (`test-env-badge.mjs` ตรวจ) · ใน LINE แยกด้วยชื่อ/รูป OA ทดสอบ

## เครื่องมือเทสอัตโนมัติบน staging (`staging-tools.js`)
เปิดเฉพาะ `sena-web-staging` (และ `localhost`) เท่านั้น — ล็อก 4 ชั้น (`env.staging.vars.STAGING_TEST_AUTH_ENABLED="true"` + hostname allowlist + ใช้ `ADMIN_KEY` ของ staging ที่มีอยู่แล้ว ไม่ต้องสร้าง Secret เพิ่ม + `Origin` และ rate limit `login_attempts`; production ตอบ 404 เสมอ)

- **`GET /staging-test`** — หน้าแผงควบคุมเฉพาะ staging สำหรับกดสลับบัญชีทดสอบ 1–9, พิมพ์จำลองคำสั่ง Badbot และกดล้างข้อมูลได้จากเบราว์เซอร์/มือถือตรงๆ (prod ตอบ 404)
- **`POST /api/member/staging-login`** — ล็อกอินเป็นบัญชีทดสอบจำลอง `slot` 1–9 (`U0000...dead000<slot>`, `test:slot<slot>`) ออก cookie `__Host-sena-member` อายุ 1 ชม. โดยไม่ต้องผ่านหน้าจอ LINE Login (รับ `ADMIN_KEY` ผ่าน `Authorization: Bearer <key>`, body `{ key }`, หรือ cookie `__Host-sena`)
  - ตัวเลือก: `{ slot: 1..9, name, gender: "M"|"F", lv, admin: true|false, unlinked: true|false }`
- **`POST /api/member/staging-cleanup`** — ล้าง session/link/profile ของบัญชีทดสอบ `slots` (ค่าเริ่มต้น 1–9) และตั้ง `removeFromRoster: true` เพื่อลบชื่อ `test:slot*` ออกจากรายชื่อทั้งสองสนาม
- **`POST /api/line/staging-simulate`** — จำลองคำสั่ง/postback/notice `#xxxxx` ของ Badbot กับ `sena-db-staging` โดยไม่ยิง LINE Reply/Push API คืนข้อความ/การ์ด Flex (ตัด `userId` สมาชิกจริงออกเสมอ) และตั้ง `validate: true` เพื่อตรวจโครงสร้างกับ LINE Validate API ได้

