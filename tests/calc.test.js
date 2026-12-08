'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../public/js/calc.js');
const R = require('../public/js/rules.js');

test('dollars: parse, format and show amounts', () => {
  assert.equal(C.parseAmount('12'), 1200);
  assert.equal(C.parseAmount('12.5'), 1250);
  assert.equal(C.parseAmount('$1,200.00'), 120000);
  for (const bad of ['', '0', '0.00', '-5', 'abc', '1.234', '12,5x', null, undefined]) assert.equal(C.parseAmount(bad, 'USD'), null, String(bad));
  assert.equal(C.money(1250, 'USD'), '$12.50');
  assert.equal(C.money(0, 'USD'), '$0.00');
  assert.equal(C.signed(-300, 'USD'), '−$3.00');
  assert.equal(C.signed(300, 'USD'), '+$3.00');
  assert.equal(C.plain(1250, 'USD'), '12.50');
});

test('won: whole numbers, no decimals, thousands separators', () => {
  assert.equal(C.parseAmount('12000', 'KRW'), 12000);
  assert.equal(C.parseAmount('12,000', 'KRW'), 12000);
  assert.equal(C.parseAmount('₩12,000', 'KRW'), 12000);
  assert.equal(C.parseAmount('￦12,000', 'KRW'), 12000);
  assert.equal(C.parseAmount('12,000원', 'KRW'), 12000);
  for (const bad of ['', '0', '12.5', '12.0', '-1000', 'abc', '12 000 000 000 000']) assert.equal(C.parseAmount(bad, 'KRW'), null, bad);
  assert.equal(C.money(12000, 'KRW'), '₩12,000');
  assert.equal(C.money(0, 'KRW'), '₩0');
  assert.equal(C.money(1234567, 'KRW'), '₩1,234,567');
  assert.equal(C.signed(-3000, 'KRW'), '−₩3,000');
  assert.equal(C.plain(30000, 'KRW'), '30,000');
  assert.equal(C.parseAmount(C.plain(1234567, 'KRW'), 'KRW'), 1234567, 'what an input shows can be read back');
  assert.equal(C.money(1250, 'EUR'), '$12.50', 'an unknown currency falls back to dollars');
});

test('splits never lose or invent a unit, in either currency', () => {
  for (const total of [1, 2, 3, 100, 1001, 99999, 10000]) {
    for (const n of [1, 2, 3, 7]) {
      const ids = Array.from({ length: n }, (_, i) => 'u' + i);
      const s = C.splitShares(total, ids);
      assert.equal(Object.values(s).reduce((a, b) => a + b, 0), total);
      assert.ok(Math.max(...Object.values(s)) - Math.min(...Object.values(s)) <= 1);
    }
  }
  assert.deepEqual(C.splitShares(10000, ['a', 'b', 'c']), { a: 3334, b: 3333, c: 3333 });
  const s = C.customSplit(12000, ['a', 'b', 'c'], { a: 5000 });
  assert.deepEqual(s.shares, { a: 5000, b: 3500, c: 3500 });
  assert.equal(C.customSplit(10000, ['a', 'b'], { a: 11000 }).error, 'over');
  assert.equal(C.customSplit(10000, ['a', 'b'], { a: 6000, b: 4000 }).error, null);
  assert.equal(C.customSplit(10000, ['a', 'b'], { a: 6000, b: 3000 }).error, 'mismatch');
  assert.equal(C.customSplit(10000, ['a', 'b', 'c'], { a: 6000, b: 4000 }).error, 'nothing-left');
});

test('dates', () => {
  assert.ok(C.validISO('2030-02-28')); assert.ok(C.validISO('2028-02-29'));
  for (const bad of ['2030-02-30', '2030-13-01', '2030-1-1', '20300101', '', null, 20300101, '1969-12-31', '2101-01-01']) assert.ok(!C.validISO(bad), String(bad));
  assert.equal(C.addDays('2030-12-31', 1), '2031-01-01');
});

test('account rules', () => {
  assert.equal(R.validateUserId('good_id-1.x'), '');
  assert.equal(R.normId('  MiXeD '), 'mixed');
  assert.equal(R.validatePassword('abcdef'), '');
  assert.equal(R.validatePassword(undefined), 'Enter a password.');
});
