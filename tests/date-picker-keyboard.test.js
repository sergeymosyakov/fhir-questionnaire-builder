// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { createDatePicker } from '../js/ui/date-picker.js';

const key = (el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const cal = () => document.querySelector('[data-testid="dp-cal"]');

describe('date-time picker value', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it.each([
    ['2024-05-05T10:30:00+05:00', '2024-05-05T10:30:00+05:00'],
    ['2024-05-05T10:30:15.250Z', '2024-05-05T10:30:15.250Z'],
    ['2024-05-05T10:30:00', '2024-05-05T10:30:00'],
    ['2024-05-05T10:30', '2024-05-05T10:30:00'],
  ])('Set with no change keeps the zone and seconds of %s', (value, expected) => {
    const dp = createDatePicker({ value, withTime: true });
    document.body.append(dp.el);
    dp.el.click();
    cal().querySelector('.dp-footer-btn--set').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(dp.getValue()).toBe(expected);
  });
});

describe('date picker keyboard operation', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  function open(value = '2026-03-10') {
    const changes = [];
    const dp = createDatePicker({ value, onChange: v => changes.push(v) });
    document.body.append(dp.el);
    key(dp.el, 'Enter');
    return { dp, changes };
  }

  it('opens as a dialog and moves focus to the selected day', () => {
    open();
    expect(cal().getAttribute('role')).toBe('dialog');
    expect(document.activeElement.getAttribute('aria-label')).toBe('10 March 2026');
    expect(document.activeElement.getAttribute('role')).toBe('button');
  });

  it('has a single tab stop in the day grid and arrow keys move it', () => {
    open();
    expect(cal().querySelectorAll('[data-testid="dp-day"][tabindex="0"]')).toHaveLength(1);
    key(document.activeElement, 'ArrowRight');
    expect(document.activeElement.textContent).toBe('11');
    key(document.activeElement, 'ArrowDown');
    expect(document.activeElement.textContent).toBe('18');
    key(document.activeElement, 'ArrowLeft');
    key(document.activeElement, 'ArrowUp');
    expect(document.activeElement.textContent).toBe('10');
    key(document.activeElement, 'Home');
    expect(document.activeElement.textContent).toBe('1');
  });

  it('Enter on a day commits it and closes the popup', () => {
    const { dp, changes } = open();
    key(document.activeElement, 'ArrowRight');
    key(document.activeElement, 'Enter');
    expect(changes).toEqual(['2026-03-11']);
    expect(dp.getValue()).toBe('2026-03-11');
    expect(cal()).toBeNull();
    expect(document.activeElement).toBe(dp.el);
  });

  it('Enter on the next-month button works and keeps focus on it', () => {
    open();
    const next = cal().querySelector('[data-testid="dp-nav-next"]');
    next.focus();
    key(next, 'Enter');
    expect(cal().querySelector('[data-testid="dp-month-lbl"]').textContent).toBe('April 2026');
    expect(document.activeElement.dataset.testid).toBe('dp-nav-next');
  });

  it('drills from the month label to the months grid with the keyboard', () => {
    open();
    const lbl = cal().querySelector('[data-testid="dp-month-lbl"]');
    lbl.focus();
    key(lbl, 'Enter');
    expect(cal().querySelectorAll('[data-testid="dp-cell"]')).toHaveLength(12);
    expect(document.activeElement.getAttribute('aria-label')).toBe('March 2026');
    key(document.activeElement, 'ArrowRight');
    key(document.activeElement, 'Enter');
    expect(cal().querySelector('[data-testid="dp-month-lbl"]').textContent).toBe('April 2026');
  });
});

describe('date picker Tab and aria-expanded', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('Tab from the last stop closes the popup and returns to the trigger', () => {
    const dp = createDatePicker({ value: '2026-03-10' });
    document.body.append(dp.el);
    key(dp.el, 'Enter');
    expect(dp.el.getAttribute('aria-expanded')).toBe('true');
    const stops = [...cal().querySelectorAll('[tabindex="0"], button:not(:disabled), input')];
    const last = stops.at(-1);
    last.focus();
    key(last, 'Tab');
    expect(cal()).toBeNull();
    expect(document.activeElement).toBe(dp.el);
    expect(dp.el.getAttribute('aria-expanded')).toBe('false');
  });

  it('Tab between stops inside the popup keeps it open', () => {
    const dp = createDatePicker({ value: '2026-03-10' });
    document.body.append(dp.el);
    key(dp.el, 'Enter');
    const first = cal().querySelector('button:not(:disabled)');
    first.focus();
    key(first, 'Tab');
    expect(cal()).not.toBeNull();
  });
});
