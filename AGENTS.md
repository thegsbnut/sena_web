# คำแนะนำสำหรับ AI coding agent (GPT/Codex/Antigravity ฯลฯ)

อ่าน `CLAUDE.md` ก่อนเริ่มงาน — เป็นที่รวมกฎของโปรเจกต์ทั้งหมด (stack, ข้อตกลง, คำสั่ง, config) ใช้กับทุกเครื่องมือ ไม่ต้องทำตามที่นี่ซ้ำ
ถ้าทำงานผ่าน Antigravity Remote Agent ให้ทำตามหัวข้อ "Antigravity Remote Agent" ท้ายไฟล์นี้ด้วย

จากนั้นอ่าน `HANDOFF.md` เพื่อดูว่างานล่าสุดค้างอยู่ตรงไหน

กฎย่อที่ห้ามพลาด:
- ภาษาไทยในข้อความที่ผู้ใช้เห็น
- `npm test` และ `npm run build` ต้องผ่านก่อน push
- รัน `npm run format` ก่อน commit
- push ขึ้น `main` = deploy production · push ขึ้น `staging` = deploy เว็บทดสอบ
- ลำดับ: branch งานจาก `main` → checks ผ่าน → merge เข้า `staging` + เขียนขั้นตอนลองใน `HANDOFF.md` → เจ้าของลอง → เจ้าของสั่งจึง merge branch งานเข้า `main` (รายละเอียด: หัวข้อ "ลำดับการพัฒนา" ใน `CLAUDE.md`)
- ห้าม commit secrets

## Antigravity Remote Agent (ย้ายมาจาก CLAUDE.md)
- ใช้กฎในหัวข้อนี้เฉพาะตอนทำงานผ่าน Antigravity Remote Agent เท่านั้น — ทำตาม "ลำดับการพัฒนา" ใน `CLAUDE.md` และเพิ่ม:
- รัน `npm run format`, `npm test` และ `npm run build` ตามกฎเดิม — ข้อยกเว้นเดียวของกฎ "ส่งต่อได้เมื่อ test/build ผ่านเท่านั้น": หากเช็กที่บังคับรันไม่ได้ ให้รายงานคำสั่งกับ error ที่เจอ แล้วรอเจ้าของโปรเจกต์ตัดสินใจก่อนส่งงาน (และห้าม merge เข้า staging)
- เมื่อ checks ผ่าน: merge เข้า `staging` ตามข้อ 3 ของ "ลำดับการพัฒนา" แล้วใช้ GitHub plugin (`gh api` / `gh pr create`) เปิด Draft PR จาก branch งานเข้า `main` พร้อมลิงก์ PR, สรุปสิ่งที่แก้, ผล checks และขั้นตอนลองบน staging ให้เจ้าของตรวจและกด merge เอง
- หากถามให้วิเคราะห์หรือรีวิวอย่างเดียว ให้ตอบในแชตโดยไม่ต้องสร้าง branch หรือเปิด PR

