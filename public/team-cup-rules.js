// Team Cup rules (two teams of 5 or 6, every in-team pair plays once, the last match is
// the locked Final). Pure: shared by the Cup page and the Worker, like custom-split.js.
// Spec: docs/superpowers/specs/2026-11-26-team-cup-design.md
(function (root) {
  const SIZES = [5, 6];
  const score = v => Number.isInteger(v) && v >= 0 && v <= 999;
  const key = pair => [...pair].sort((a, b) => a - b).join(',');
  // Every pair of team slots 0..n-1, in a fixed order.
  function pairs(n) {
    const out = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) out.push([i, j]);
    return out;
  }
  const matchCount = n => (n * (n - 1)) / 2;
  // Who may play the Final: only the team's top level, or the top player plus the next
  // level when the top is alone. `fixed` are always in; `choose` lists the slots the
  // organizer picks `need` more from (need 0 = decided automatically).
  function finalOptions(levels) {
    const order = [...new Set(levels)].sort((a, b) => b - a);
    const at = lv => levels.flatMap((v, i) => (v === lv ? [i] : []));
    const top = at(order[0]);
    if (top.length === 2) return { fixed: top, choose: [], need: 0 };
    if (top.length > 2) return { fixed: [], choose: top, need: 2 };
    const next = order.length > 1 ? at(order[1]) : [];
    if (next.length === 1) return { fixed: [top[0], next[0]], choose: [], need: 0 };
    return { fixed: top, choose: next, need: 1 };
  }
  function autoFinal(levels) {
    const o = finalOptions(levels);
    return o.need === 0 ? [...o.fixed].sort((a, b) => a - b) : null;
  }
  function validFinal(levels, pair) {
    if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1]) return false;
    if (!pair.every(i => Number.isInteger(i) && i >= 0 && i < levels.length)) return false;
    const o = finalOptions(levels);
    const rest = pair.filter(i => !o.fixed.includes(i));
    return (
      o.fixed.every(i => pair.includes(i)) &&
      rest.length === o.need &&
      rest.every(i => o.choose.includes(i))
    );
  }
  // A draft order: every in-team pair except the Final, each exactly once.
  function validOrder(n, final, order) {
    if (!Array.isArray(order) || order.length !== matchCount(n) - 1) return false;
    const want = new Set(pairs(n).map(key));
    want.delete(key(final));
    const seen = new Set();
    for (const pair of order) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !pair.every(i => Number.isInteger(i) && i >= 0 && i < n) ||
        pair[0] === pair[1]
      )
        return false;
      const k = key(pair);
      if (!want.has(k) || seen.has(k)) return false;
      seen.add(k);
    }
    return true;
  }
  // The pairs left to order, Final removed (the starting draft for a leader).
  const draftPairs = (n, final) => pairs(n).filter(p => key(p) !== key(final));
  function buildMatches(finals, orders) {
    const matches = orders[0].map((a, k) => ({ a: [...a], b: [...orders[1][k]], sa: '', sb: '' }));
    matches.push({ a: [...finals[0]], b: [...finals[1]], sa: '', sb: '', final: true });
    return matches;
  }
  const played = m => score(m.sa) && score(m.sb) && m.sa !== m.sb;
  // Team result: more matches won is champion; a tie goes to the Final winner.
  // winner = 0 (team A) | 1 (team B) | null while any match is missing a score.
  function result(matches) {
    const wins = [0, 0],
      points = [0, 0];
    let finalWinner = null;
    for (const m of matches) {
      if (!played(m)) continue;
      const w = m.sa > m.sb ? 0 : 1;
      wins[w]++;
      points[0] += m.sa;
      points[1] += m.sb;
      if (m.final) finalWinner = w;
    }
    const complete = matches.length > 0 && matches.every(played);
    let winner = null,
      byFinal = false;
    if (complete) {
      if (wins[0] !== wins[1]) winner = wins[0] > wins[1] ? 0 : 1;
      else {
        winner = finalWinner;
        byFinal = true;
      }
    }
    return { wins, points, finalWinner, winner, byFinal, complete };
  }
  root.SenaTeamCup = {
    SIZES,
    pairs,
    matchCount,
    finalOptions,
    autoFinal,
    validFinal,
    validOrder,
    draftPairs,
    buildMatches,
    played,
    result,
    pairKey: key,
  };
})(typeof window === 'undefined' ? globalThis : window);
