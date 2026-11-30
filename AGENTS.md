# คำแนะนำสำหรับ AI coding agent (GPT/Codex/Antigravity ฯลฯ)

อ่าน `CLAUDE.md` ก่อนเริ่มงาน — เป็นที่รวมกฎของโปรเจกต์ทั้งหมด (stack, ข้อตกลง, คำสั่ง, config) ใช้กับทุกเครื่องมือ ไม่ต้องทำตามที่นี่ซ้ำ
ถ้าทำงานผ่าน Antigravity Remote Agent ให้ทำตามหัวข้อ "Antigravity Remote Agent" ใน `CLAUDE.md` ด้วย

จากนั้นอ่าน `HANDOFF.md` เพื่อดูว่างานล่าสุดค้างอยู่ตรงไหน

กฎย่อที่ห้ามพลาด:
- ภาษาไทยในข้อความที่ผู้ใช้เห็น
- `npm test` และ `npm run build` ต้องผ่านก่อน push
- รัน `npm run format` ก่อน commit
- push ขึ้น `main` = deploy production · push ขึ้น `staging` = deploy เว็บทดสอบ
- ลำดับ: branch งานจาก `main` → checks ผ่าน → merge เข้า `staging` + เขียนขั้นตอนลองใน `HANDOFF.md` → เจ้าของลอง → เจ้าของสั่งจึง merge branch งานเข้า `main` (รายละเอียด: หัวข้อ "ลำดับการพัฒนา" ใน `CLAUDE.md`)
- ห้าม commit secrets
