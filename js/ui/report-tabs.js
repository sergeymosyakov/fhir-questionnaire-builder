// A tab strip over report panels: the first panel shows, the others wait for their tab. Arrow keys, Home and End move between tabs.
// data-testid registry: report-tabs, report-tab-<id>, report-panel-<id>
import { el } from './el.js';

export class ReportTabs {
  /** @param {{ id: string, label: string, nodes: HTMLElement[] }[]} tabs */
  constructor(tabs) {
    this.el = el('div', 'report-tabs', null, 'report-tabs');
    const list = el('div', 'report-tabs-list');
    list.setAttribute('role', 'tablist');
    this.tabs = tabs.map(({ id, label, nodes }) => {
      const button = el('button', 'report-tab', label, `report-tab-${id}`);
      button.type = 'button';
      button.id = `report-tab-${id}`;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', `report-panel-${id}`);
      const panel = el('div', 'report-panel', null, `report-panel-${id}`);
      panel.id = `report-panel-${id}`;
      panel.setAttribute('role', 'tabpanel');
      panel.tabIndex = 0;
      panel.setAttribute('aria-labelledby', button.id);
      panel.append(...nodes);
      button.addEventListener('click', () => this.select(id));
      button.addEventListener('keydown', (e) => this._key(e, id));
      list.append(button);
      return { id, button, panel };
    });
    this.el.append(list, ...this.tabs.map((t) => t.panel));
    this.select(tabs[0].id);
  }

  select(id, focus = false) {
    for (const t of this.tabs) {
      const on = t.id === id;
      t.button.setAttribute('aria-selected', String(on));
      t.button.tabIndex = on ? 0 : -1;
      t.panel.hidden = !on;
      if (on && focus) t.button.focus();
    }
  }

  _key(e, id) {
    const at = this.tabs.findIndex((t) => t.id === id);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: this.tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    this.select(this.tabs[(to + this.tabs.length) % this.tabs.length].id, true);
  }
}
