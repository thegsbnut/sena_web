# โมดูลและข้อควรระวังรายเรื่อง

ย้ายมาจาก `CLAUDE.md` (ลดขนาด context ตอนเริ่ม session) — อ่านหัวข้อที่เกี่ยวกับไฟล์/เรื่องที่กำลังแก้ ก่อนแก้

## โมดูลฝั่ง Worker
| ไฟล์ | หน้าที่ |
|---|---|
| `worker.js` | router, admin login (ADMIN_KEY → cookie `__Host-sena`), `/api/state`, `/api/generate`, `/b/<code>` short bill link |
| `booking.js` | `/api/booking` รอบประจำ, ลงชื่อ/ถอน, waitlist, จัดตาราง, Cup calendar |
| `billing.js` | `/api/billing` บิล, PromptPay QR, อัปโหลด/ดูสลิป, ข้อความบิลใน LINE |
| `member.js`, `member-shared.js` | LINE Login ผ่าน LIFF (verify idToken กับ LINE), session `__Host-sena-member`, ผูกบัญชี LINE กับชื่อผู้เล่นทั้งสองก๊วน |
| `line.js` | `/api/line/webhook` (ตรวจ HMAC), จับคู่กลุ่มด้วย `/badbot <code>`, หน้า admin เชื่อมกลุ่ม |
| `line-reply.js`, `line-mentions.js` | ตอบคำสั่ง/ปุ่มในกลุ่ม, สร้างข้อความ mention |
| `line-roster-card.js`, `line-bill-card.js`, `line-board-cards.js` | การ์ด Flex รายชื่อผู้ตี / สรุปบิลจ่ายครบ / ตารางจัดคู่ อันดับ ผล Cup (badge PNG ใน `public/badges/`) |
| `line-nudge.js` | ตามบิลค้างตอนเช้าแบบไม่ push: ข้อความตัวอักษรแรกของวัน (หลัง 08:00 เวลาไทย) ในกลุ่มที่ผูกก๊วน → ตอบการ์ดบิลค้างด้วย reply token ของข้อความนั้น 1 ครั้งต่อกลุ่มต่อวัน (ตาราง `line_daily_nudges`) |
| `sponsors.js`, `line-sponsor-card.js`, `line-sponsor-mark.js` | สปอนเซอร์วันแข่ง Cup: ตาราง `cup_sponsors`, ลง/แก้/ลบผ่าน `/api/booking` (`sponsorSave`/`sponsorDelete`), ย้ายตามปฏิทิน Cup, การ์ดขอบคุณ + แท็กตัวจริง, แถบท้ายการ์ด (ยกเว้นขุนเงิน) ตั้งแต่ลงถึง Cup+7 วัน — spec `docs/superpowers/specs/2026-11-20-cup-sponsors-design.md` |
| `team-cup.js`, `public/team-cup-rules.js`, `public/team-cup.js` | Cup โหมด Team (2 ทีม 10/12 คน, หัวหน้าดราฟลำดับคู่แบบปิด, Final ล็อกคน LV สูงสุด): ตาราง `team_cups` แยกจาก `club_state` (ห้ามเก็บดราฟใน state — `guestState` ส่ง `state.cup` ให้ทุกคน), `/api/teamcup` กรองข้อมูลตามผู้ดู, ประวัติ `mode:'team'` ใน Leaderboard, notice `teamCupReady`/`teamCupReveal` — spec `docs/superpowers/specs/2026-11-26-team-cup-design.md` |
| `backups.js`, `leaderboard.js`, `booking-holidays.js` | backup state, ตารางคะแนน Cup, วันหยุด |
| `public/engine.js` | อัลกอริทึมจัดคู่ (`globalThis.Sena.generate`) ใช้ทั้งในเบราว์เซอร์และ Worker |
| `public/custom-split.js`, `public/billing-custom.js` | บิลอื่นๆ (ค่าข้าว ฯลฯ ไม่ผูกกับรอบตีแบด): ตัวคำนวณหาร 3 แบบ (`globalThis.SenaCustomSplit.split` ใช้ทั้งเบราว์เซอร์และ Worker) + ฟอร์มสร้าง/แก้; ฝั่ง Worker อยู่ใน `billing.js` (`action=custom` / `people`, สิทธิ์ `manager` = ผู้จัดหรือคนสร้างบิล) — spec `docs/superpowers/specs/2026-11-16-custom-bills-design.md` |
| `staging-tools.js` | endpoint เทสเฉพาะ staging (`/api/member/staging-login`, `staging-cleanup`, `/api/line/staging-simulate`) ล็อกด้วย `STAGING_TEST_AUTH_ENABLED` + hostname + `ADMIN_KEY` ของ staging (prod คืน 404 เสมอ) — ดู `docs/STAGING.md` |

## ข้อควรระวังที่เคยพลาด (ละเอียด)
- แท็บบิล = iframe `#billsFrame` (`/billing.html`) ใน `court.html`; กดซ้ำส่ง `bills-refresh`; ห้ามลบ `#session` (ซ่อนด้วย `hidden`, `app.js` อ้าง id) — spec `2026-11-13-bills-tab-design.md`
- **สลิปที่แนบ = จ่ายแล้วทันที** (เฉพาะเงินสดรอผู้จัดยืนยัน) ผู้จัดทำได้แค่ "ให้ส่งใหม่"; `/api/member/bills` ต้องเป็น path นี้ ไม่ใช่ `?action=`; บิลที่โชว์ QR ใช้ `openMineId()` ตัวเดียวทั้งรายการและ `fillMine`
- AI ตรวจสลิป (`slip-check.js`, spec `2026-11-12-slip-ai-check-design.md`) เป็นแค่ตัวช่วยผู้จัด ห้ามเปลี่ยนสถานะอัตโนมัติ ห้ามให้ผู้เล่นเห็น; `payer.amount` เป็นสตางค์; `rejectNote` ผู้เล่นเห็น ห้ามมีชื่อคนอื่น ≤ 240 ตัวอักษร
- วันตีพิเศษ (`session.special`, actions `specialSave`/`specialDelete` ใน `booking.js`, ผู้จัดเท่านั้น): 1 วัน = 1 รอบ (id = วันที่ เหมือนรอบปกติ บิลผูก club+วันที่) ห้ามตรงวันตีประจำหรือวันที่มีรอบแล้ว · ผู้จัด (LINE) ที่สร้างถูกลงชื่อเป็นคนแรก · ไม่ลงขาประจำ ไม่เป็น Cup ไม่ถูกข้ามวันหยุด บันทึกตั้งค่าไม่ทับเวลา/ขนาด · แก้วันที่ได้ (คนที่ลงย้ายตาม, notice `specialMove` แท็ก + การ์ดวันใหม่) · สร้างแล้ว notice `specialNew` ให้ Badbot ส่งการ์ดรายชื่อวันนั้น · ยกเลิกแล้ว notice `specialCancel` ให้ Badbot แท็กคนที่ลงชื่อ · แก้เวลา/สนามที่มีคนลง notice `specialChange` · รอบประจำ: ปุ่มยกเลิก/เปิดรอบอีกครั้งในหน้ารายละเอียด (`roundCancel`, `session.cancelled` → skipped, notice `roundCancel`/`roundReopen`) — เปลี่ยนเวลาในตั้งค่าไม่แท็ก (เจ้าของไม่เอา)
- Leaderboard ผูกผู้เล่นด้วย id (`teamIds`, ตาราง `cup_name_ids`) เปลี่ยนชื่อผู้เล่นแล้วประวัติตามเอง; ก๊วนผูกกลุ่ม LINE ได้ห้องเดียว แต่สองก๊วนผูกห้องเดียวกันได้
- ข้อความน้องขุนเงิน / รูปการ์ด / วิธีดู log production: `BADBOT-REPLY.md` · LIFF / แจ้งเข้ากลุ่ม (`line-notice:client` `stage`): `LINE-LIFF.md`

