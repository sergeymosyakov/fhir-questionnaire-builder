import { describe, it, expect } from 'vitest';
import { updateStyle } from '../js/ui/modals/appearance-sections/helpers.js';

describe('updateStyle', () => {
  const css = 'color: red; text-align: center; font-size: 20px';

  it('ticking Bold keeps the other declarations and a named color', () => {
    expect(updateStyle(css, { bold: true, italic: false, color: undefined }))
      .toBe('color: red; text-align: center; font-size: 20px; font-weight: bold');
  });

  it('clearing the color removes only the color', () => {
    expect(updateStyle(css, { bold: false, italic: false, color: '' })).toBe('text-align: center; font-size: 20px');
  });

  it('a picked color replaces the old one', () => {
    expect(updateStyle(css, { bold: false, italic: true, color: '#ff0000' }))
      .toBe('text-align: center; font-size: 20px; font-style: italic; color: #ff0000');
  });

  it('unticking Bold removes it and nothing else', () => {
    expect(updateStyle('font-weight: bold; margin: 0', { bold: false, italic: false, color: undefined })).toBe('margin: 0');
  });

  it('works from an empty style', () => {
    expect(updateStyle('', { bold: true, italic: true, color: '#00f' })).toBe('font-weight: bold; font-style: italic; color: #00f');
  });
});
