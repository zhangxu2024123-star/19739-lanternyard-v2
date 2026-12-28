'use strict';
// Injectable clock so loan-lifecycle rules are deterministic in tests.
const config = require('./config');

function createClock(initialToday) {
  let today = initialToday || config.DESK.today;
  if (config.parseDay(today) === null) throw new RangeError(`invalid clock day: ${today}`);
  return {
    today() { return today; },
    setToday(day) {
      if (config.parseDay(day) === null) throw new RangeError(`invalid clock day: ${day}`);
      today = day;
      return today;
    }
  };
}

module.exports = { createClock };
