# LINE date deep link Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ปุ่ม `จอง / ถอน` บนการ์ดรายชื่อ และ `🎁 ร่วมเป็นสปอนเซอร์` บนการ์ดสปอนเซอร์ พาเข้าหน้าจองของวันบนการ์ดเลย

**Architecture:** ลิงก์แนบ `date=YYYY-MM-DD` (+ `open=sponsor`) → `liff.js` ส่งต่อ (รวมตอน LINE login) → `/court?date=…#booking` → `booking.js` ทำงานครั้งเดียวหลัง `load()` แรกที่สำเร็จ แล้วลบ query ทิ้ง

**Tech Stack:** Cloudflare Worker, vanilla JS, node --test

**Spec:** `docs/superpowers/specs/2026-11-21-line-date-deeplink-design.md`

## Global Constraints
- รับ `date` เฉพาะ `^\d{4}-\d{2}-\d{2}$`, `open` เฉพาะ `sponsor` — ค่าอื่นทิ้ง
- ข้อความแถบ: `มาจาก LINE · วันที่ในการ์ด: <displayDate>` / `ไม่พบรอบวันที่ <displayDate> แล้ว`
- ห้ามเปิดหน้าต่างถอนเอง ห้ามจอง/ลงสปอนเซอร์โดยไม่กดยืนยัน
- escape ทุกข้อความที่ใส่ `innerHTML`

## Review Focus
- `date` ผิดรูปแบบหรือเป็น HTML → ทิ้ง ไม่แสดง
- รอบอยู่ใต้ "ดูวันเพิ่มเติม" → กางออกก่อนไฮไลต์
- poll 60 วินาที / รีเฟรช → ไม่เด้งซ้ำ
- ยังไม่ล็อกอิน → `date` รอดผ่าน `redirectUri`
- `LINE_BOOKING_URL` มี query/hash ของตัวเอง → คง hash `#booking` ไว้

---

### Task 1: ลิงก์บนการ์ดแนบวันที่ (Worker)
**Files:** `member.js` (`liffUrl`), `line-reply.js` (`bookingUrl`, `courtUrl`, `rosterCard`, `sponsorMessages`, `sponsorList`), test `test-line-reply.mjs`
- `liffUrl(env, club, page, bill, extra = {})` — `extra` = `{ date, open }` ใส่ query เมื่อมีค่า
- `bookingUrl(env, club, target = {})` / `courtUrl(env, club, target = {})` — `target` = `{ date, open }`
- `rosterCard` ใช้ `bookUrl: bookingUrl(env, club, { date: session.id })` หลังเลือกรอบ (การ์ดว่างใช้ลิงก์เดิม)
- การ์ดสปอนเซอร์ใช้ `bookingUrl(env, club, { date: cupDate, open: 'sponsor' })`
- [ ] เทส: roster postback → footer uri มี `date=<รอบ>`; โหมด LIFF → `liff.line.me/...&date=`; `badbot sponsor sena` → ปุ่มมี `date` + `open=sponsor`
- [ ] แก้โค้ด รัน `npm test` ผ่าน, commit

### Task 2: liff.js ส่งต่อ
**Files:** `public/liff.js`
- `readTarget` อ่าน `date`/`open` (กรองตาม Global Constraints); `openCourt` ใส่ใน `/court?…`; `startLogin` ใส่ใน `redirectUri`
- [ ] `npm run build`, commit

### Task 3: หน้าจองรับ deep link
**Files:** `public/booking.js`, `public/booking.css`
- อ่าน `date`/`open` จาก `location.search` ตอนเริ่ม แล้ว `history.replaceState` ลบออก
- หลัง `load()` แรกที่สำเร็จ: `applyDeepLink()` ตาม spec (แถบ `#bookingFromLine` + ปุ่ม ✕, `focusId`, `showAllDates` ถ้าจำเป็น, review / details / `openSponsor`)
- แถบหายเมื่อจองหรือถอนสำเร็จ
- [ ] ลองในเครื่องด้วย Playwright (`docs/DEV-NOTES.md`), `npm test`, `npm run format`, commit
