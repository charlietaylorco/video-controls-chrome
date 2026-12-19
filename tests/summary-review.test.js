const {test} = require('node:test');
const assert = require('node:assert/strict');
const {periods} = require('../summary-review.js');

function range(name, now) {
  const {matches} = periods(now).find(period => period.id === name);
  return date => matches({savedAt:date.getTime(), publishedAt:now.toISOString()});
}

test('Review uses local save dates, Monday weeks and half-open calendar months across New Year', () => {
  const now = new Date(2026,0,4,12); // Sunday
  const today = range('today',now), yesterday = range('yesterday',now);
  const week = range('week',now), lastWeek = range('last-week',now);
  const month = range('month',now), lastMonth = range('last-month',now);
  const sunday = new Date(2026,0,4), saturday = new Date(sunday - 1);
  assert.ok(today(sunday) && !today(saturday) && !today(new Date(2026,0,5)));
  assert.ok(!yesterday(sunday) && yesterday(saturday));
  assert.ok(week(sunday) && week(new Date(2025,11,29)));
  assert.ok(!week(new Date(2025,11,28,23,59)) && lastWeek(new Date(2025,11,28,23,59)));
  assert.ok(lastWeek(new Date(2025,11,22)) && !lastWeek(new Date(2025,11,29)));
  assert.ok(month(new Date(2026,0,1)) && !month(new Date(2025,11,31)));
  assert.ok(!lastMonth(new Date(2026,0,1)) && lastMonth(new Date(2025,11,1)));
  assert.ok(!lastMonth(new Date(2025,10,30)));
  const monday = new Date(2026,0,5,12);
  assert.ok(!range('week',monday)(sunday) && range('last-week',monday)(sunday));
  for (const {id,matches} of periods(now)) assert.equal(matches({publishedAt:now}), id === 'all');
});

test('Review rolling ranges include today and track daylight saving boundaries', t => {
  const timezone = process.env.TZ;
  t.after(() => {
    if (timezone === undefined) delete process.env.TZ;
    else process.env.TZ = timezone;
  });
  process.env.TZ = 'America/Los_Angeles';
  for (const date of [new Date(2026,2,9,10),new Date(2026,10,2,10)]) {
    const day = offset => new Date(date.getFullYear(),date.getMonth(),date.getDate()+offset);
    const yesterday = range('yesterday',date);
    assert.ok(yesterday(day(-1)) && yesterday(new Date(day(0)-1)));
    assert.ok(!yesterday(new Date(day(-1)-1)) && !yesterday(day(0)));
    assert.ok(range('seven',date)(day(-6)) && !range('seven',date)(new Date(day(-6)-1)));
    const thirty = range('thirty',date), older = range('older',date);
    assert.ok(thirty(day(-29)) && !older(day(-29)));
    assert.ok(!thirty(new Date(day(-29)-1)) && older(new Date(day(-29)-1)));
  }
});
