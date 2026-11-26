import { test } from 'node:test';
import assert from 'node:assert/strict';
import './public/team-cup-rules.js';

const R = globalThis.SenaTeamCup;

test('every in-team pair plays once and everyone gets the same quota', () => {
  for (const [n, matches, each] of [
    [5, 10, 4],
    [6, 15, 5],
  ]) {
    const pairs = R.pairs(n);
    assert.equal(pairs.length, matches);
    assert.equal(R.matchCount(n), matches);
    const counts = Array(n).fill(0);
    for (const [i, j] of pairs) (counts[i]++, counts[j]++);
    assert.deepEqual(counts, Array(n).fill(each));
  }
});

test('Final options follow the top-level rule', () => {
  // exactly two at the top: locked
  assert.deepEqual(R.finalOptions([7.5, 7.5, 6, 5, 4.5]), { fixed: [0, 1], choose: [], need: 0 });
  assert.deepEqual(R.autoFinal([5, 7.5, 6, 7.5, 4.5]), [1, 3]);
  // three or more at the top: pick two of them
  assert.deepEqual(R.finalOptions([7, 7, 7, 5, 4]), { fixed: [], choose: [0, 1, 2], need: 2 });
  assert.equal(R.autoFinal([7, 7, 7, 5, 4]), null);
  // one at the top: top + one of the next level
  assert.deepEqual(R.finalOptions([6.5, 8, 6.5, 6.5, 5]), {
    fixed: [1],
    choose: [0, 2, 3],
    need: 1,
  });
  // one at the top and one at the next level: locked
  assert.deepEqual(R.autoFinal([8, 7, 6, 6, 5]), [0, 1]);
});

test('validFinal rejects anyone outside the allowed levels', () => {
  const lv = [7.5, 7.5, 7, 5, 4.5];
  assert.equal(R.validFinal(lv, [0, 1]), true);
  assert.equal(R.validFinal(lv, [0, 2]), false);
  const three = [7, 7, 7, 5, 4];
  assert.equal(R.validFinal(three, [0, 2]), true);
  assert.equal(R.validFinal(three, [0, 3]), false);
  const one = [6.5, 8, 6.5, 6.5, 5];
  assert.equal(R.validFinal(one, [1, 3]), true);
  assert.equal(R.validFinal(one, [0, 2]), false);
  assert.equal(R.validFinal(one, [1, 4]), false);
  assert.equal(R.validFinal(one, [1, 1]), false);
  assert.equal(R.validFinal(one, [1, 9]), false);
});

test('validOrder needs every pair except the Final exactly once', () => {
  const order = R.draftPairs(5, [0, 1]);
  assert.equal(order.length, 9);
  assert.equal(R.validOrder(5, [0, 1], order), true);
  assert.equal(R.validOrder(5, [0, 1], [...order].reverse()), true);
  assert.equal(
    R.validOrder(
      5,
      [1, 0],
      order.map(p => [p[1], p[0]]),
    ),
    true,
  );
  assert.equal(R.validOrder(5, [0, 1], order.slice(1)), false);
  assert.equal(R.validOrder(5, [0, 1], [[0, 1], ...order.slice(1)]), false);
  assert.equal(R.validOrder(5, [0, 1], [order[1], ...order.slice(1)]), false);
  assert.equal(R.validOrder(6, [2, 3], R.draftPairs(6, [2, 3])), true);
  assert.equal(R.validOrder(5, [0, 1], 'x'), false);
});

test('buildMatches pairs draft slots and ends with the Final', () => {
  const a = R.draftPairs(5, [0, 1]),
    b = R.draftPairs(5, [3, 4]);
  const m = R.buildMatches(
    [
      [0, 1],
      [3, 4],
    ],
    [a, b],
  );
  assert.equal(m.length, 10);
  assert.deepEqual(m[0], { a: a[0], b: b[0], sa: '', sb: '' });
  assert.deepEqual(m[9], { a: [0, 1], b: [3, 4], sa: '', sb: '', final: true });
});

test('result: more wins is champion, a tie goes to the Final', () => {
  const m = (sa, sb, final) => ({ a: [0, 1], b: [0, 1], sa, sb, ...(final ? { final } : {}) });
  const six4 = [...Array(6)].map(() => m(21, 10)).concat([...Array(4)].map(() => m(5, 21)));
  six4[9].final = true;
  assert.deepEqual(R.result(six4), {
    wins: [6, 4],
    points: [146, 144],
    finalWinner: 1,
    winner: 0,
    byFinal: false,
    complete: true,
  });
  const tie = [...Array(5)].map(() => m(21, 19)).concat([...Array(5)].map(() => m(10, 21)));
  tie[9] = m(18, 21, true);
  const r = R.result(tie);
  assert.equal(r.winner, 1);
  assert.equal(r.byFinal, true);
  const open = tie.slice();
  open[3] = m('', '');
  assert.equal(R.result(open).winner, null);
  assert.equal(R.result(open).complete, false);
  assert.equal(R.result([]).winner, null);
});
