// The seasonal greeting shows only around the New Year.
import { describe, it, expect } from 'vitest';
import { holidayGreetingHtml } from '../js/ui/holiday-greeting.js';

describe('holiday greeting', () => {
  it.each([[2026, 11, 15, true], [2026, 11, 31, true], [2027, 0, 10, true], [2026, 11, 14, false], [2027, 0, 11, false], [2027, 6, 1, false], [2027, 10, 20, false]])(
    '%i-%i-%i → shown: %s', (year, month, day, shown) => {
      expect(holidayGreetingHtml(new Date(year, month, day)).includes('Happy New Year')).toBe(shown);
    });
});
