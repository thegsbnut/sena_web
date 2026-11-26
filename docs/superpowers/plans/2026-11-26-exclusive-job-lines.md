# Exclusive job lines Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three job lines (snow, demon, gacha) that only organizers can grant or revoke per player.

**Architecture:** A grants table beside `player_jobs`; `badgesFrom` treats an exclusive line as worn only while its grant exists. A new `jobGrant` booking action writes grants outside the booking document. The job picker lists normal lines, the target's granted exclusives, and (organizers) a grant/revoke list.

**Tech Stack:** Cloudflare Worker + D1, vanilla JS, node:test with node:sqlite fakes.

**Spec:** `docs/superpowers/specs/2026-11-26-exclusive-job-lines-design.md`

## Global Constraints
- Exclusive lines: `snow`, `demon`, `gacha` — never in `DEFAULT_LINES`, never shown to players who do not hold them.
- `SenaJobRules.LINES` = every drawable line (normal + exclusive) so existing renderers (`resolve`, `line-roster-card.js`, `render-badges.cjs`) keep working; new `CHOOSABLE` = normal lines, `EXCLUSIVE_LINES`, `isExclusive(line)`. (Spec named this `ALL_LINES`; builder call: keep `LINES` as the full list to avoid touching every renderer.)
- Grants are per club; written outside the booking document (no revision bump).
- UI copy in Thai, as in the artifact preview.

## Review Focus
1. Player posts `action=job` with an exclusive line they don't hold → 400, line unchanged.
2. Organizer revokes a line the player is not wearing → badge unchanged.
3. Grant in club `sena` does not unlock the line in club `88`.
4. Non-owner, non-admin viewers do not receive another player's `grants` map.
5. Granting twice / revoking a missing grant → idempotent 200.

---

### Task 1: Rules, schema, badge resolution, API

**Files:** Modify `public/job-rules.js`, `schema.js`, `job-badges.js`, `booking.js`; Test `test-job-badges.mjs`

**Interfaces — Produces:**
- `SenaJobRules.{LINES, CHOOSABLE, EXCLUSIVE_LINES, isExclusive(line): boolean}`
- `SQL.playerJobGrants` → `player_job_grants (club, player_id, line, granted_at, granted_by, PK(club, player_id, line))`
- `setJobGrant(db, club, playerId, line, granted: boolean, by: string): Promise<void>` (grant also sets `player_jobs.line`)
- `readBadgeSource(db, club)` returns `.grants: [{player_id, line, granted_at}]`
- badge object gains `grants: { [line]: grantedAtISO }` only when the player holds at least one
- POST `/api/booking` `{action:'jobGrant', playerId, line, granted}` admin only → same response as `job`, `result.message` `'มอบสายแล้ว'` / `'ถอดสายแล้ว'`

- [ ] Tests (`test-job-badges.mjs`): `exclusive lines are never defaults nor choosable`; `admin grants an exclusive line: worn at once, revision unchanged`; `player cannot wear an exclusive line without a grant` (400); `player switches away and back to a granted line`; `revoking the worn line falls back to default and unchosen`; `revoking a line not worn leaves the badge`; `grants are per club`; `players cannot call jobGrant` (401); `grants map reaches only admins and the owner`.
- [ ] Run `node --test test-job-badges.mjs` → FAIL
- [ ] Implement; run → PASS; `npm test` → all pass; commit.

### Task 2: Badge art + picker UI + PNGs

**Files:** Modify `public/job-badges.js`, `public/job-badges.css`, `public/booking.js`, `public/booking.css` (or job-badges.css); add `public/badges/{snow,demon,gacha}-*.png`

**Interfaces — Consumes:** Task 1 badge `grants`, `SenaJobRules.CHOOSABLE/EXCLUSIVE_LINES`, action `jobGrant`.

- [ ] Test: exclusive art renders at lvl 1–3 without `undefined` and every `url(#…)` exists in `defsHtml()` (like the teal test); job names match spec.
- [ ] Port `snow1-3`, `demon1-3`, `gacha1-3` + gradients/filters/CSS animations from the artifact; reduced motion stops them.
- [ ] Picker: grid = `CHOOSABLE` + held exclusives (`.is-exclusive` tone class); organizers also get "✦ สายพิเศษ · ผู้จัดมอบ/ถอด" rows with `data-job-grant` buttons; revoke asks `confirm()`.
- [ ] `node scripts/render-badges.cjs snow demon gacha`; `npm test`, `npm run build`, `npm run format`; Playwright screenshot of picker; commit.
