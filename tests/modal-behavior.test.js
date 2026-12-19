// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Modal } from '../js/ui/modals/modal-base.js';

class Probe extends Modal {
  getName() { return 'probeModal'; }
  constructor() { super(); this.cancelled = vi.fn(); }
  _cancel() { this.cancelled(); this.close(); }
}
const made = [];
const make = () => { const m = new Probe(); made.push(m); m.open(); return m; };
afterEach(() => { made.splice(0).forEach(m => m.close()); });
const fire = (el, type, init = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));

describe('modal backdrop click', () => {
  it('a click on the backdrop closes the dialog', () => {
    const m = make();
    fire(m.backdrop, 'mousedown');
    fire(m.backdrop, 'click');
    expect(m.cancelled).toHaveBeenCalledTimes(1);
  });

  it('a click without a preceding mousedown (programmatic) still closes it', () => {
    const m = make();
    m.backdrop.click();
    expect(m.cancelled).toHaveBeenCalledTimes(1);
  });

  it('a text selection that starts inside the dialog and ends on the backdrop does not close it', () => {
    const m = make();
    const ta = document.createElement('textarea');
    m.body.appendChild(ta);
    fire(ta, 'mousedown');           // press inside the dialog
    fire(m.backdrop, 'click');       // release over the backdrop: the browser clicks the common ancestor
    expect(m.cancelled).not.toHaveBeenCalled();
    fire(m.backdrop, 'mousedown');   // the next real click on the backdrop works again
    fire(m.backdrop, 'click');
    expect(m.cancelled).toHaveBeenCalledTimes(1);
  });
});

describe('modal backdrop drag the other way', () => {
  it('a press on the backdrop released inside the dialog does not close it', () => {
    const m = make();
    const ta = document.createElement('textarea');
    m.body.appendChild(ta);
    fire(m.backdrop, 'mousedown');
    fire(ta, 'mouseup');
    fire(m.backdrop, 'click');
    expect(m.cancelled).not.toHaveBeenCalled();
  });

  it('a plain click on the backdrop (down and up on it) still closes it', () => {
    const m = make();
    fire(m.backdrop, 'mousedown');
    fire(m.backdrop, 'mouseup');
    fire(m.backdrop, 'click');
    expect(m.cancelled).toHaveBeenCalledTimes(1);
  });
});

describe('modal keyboard', () => {
  it('Tab with focus lost to <body> returns focus to the open dialog', () => {
    const m = make();
    document.body.focus();
    (document.activeElement)?.blur?.();
    expect(document.activeElement).toBe(document.body);
    const e = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(m.box.contains(document.activeElement) || document.activeElement === m.box).toBe(true);
  });

  it('Tab does nothing special when no dialog is open', () => {
    const m = make();
    m.close();
    (document.activeElement)?.blur?.();
    const e = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });

  it('Escape still closes the topmost dialog', () => {
    const m = make();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(m.cancelled).toHaveBeenCalledTimes(1);
  });
});
