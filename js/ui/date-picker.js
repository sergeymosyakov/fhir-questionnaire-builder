// ── Custom date picker ────────────────────────────────────────────────────────
// Lightweight portal-based calendar dropdown. No dependencies.
// Consistent with the app's design system.
//
// createDatePicker({ value, onChange, className, testid, placeholder, withTime })
//   value:       string  — 'YYYY-MM-DD' or 'YYYY-MM-DDTHH:MM:SS' or ''
//   onChange:    (isoString) => void  — called on confirm or clear
//   className:   string  — extra classes on the trigger
//   testid:      string  — data-testid on the trigger
//   placeholder: string  — text shown when no value set
//   withTime:    boolean — datetime mode: shows time inputs, value includes T...
//
// Returns { el, getValue(), setValue(v) }

const MONTH_NAMES = ['January','February','March','April','May','June',
                     'July','August','September','October','November','December'];
const MONTH_ABBR  = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const DAY_NAMES   = ['Su','Mo','Tu','We','Th','Fr','Sa'];

function _parseISO(s) {
  if (!s || s.length < 10) return null;
  const y   = parseInt(s.slice(0,4),  10);
  const m   = parseInt(s.slice(5,7),  10) - 1;
  const d   = parseInt(s.slice(8,10), 10);
  const h   = s.length >= 16 ? (parseInt(s.slice(11,13), 10) || 0) : 0;
  const min = s.length >= 16 ? (parseInt(s.slice(14,16), 10) || 0) : 0;
  return (isNaN(y)||isNaN(m)||isNaN(d)) ? null : { y, m, d, h, min };
}

function _toISO(y, m, d) {
  return `${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
}

// The time of day picked, with the seconds (when the time did not change) and the time zone the value already had.
function _withTime(previous, h, min) {
  const [, oldTime, seconds, zone = ''] = previous?.match(/T(\d\d:\d\d)(:\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/) ?? [];
  const time = `${String(h).padStart(2,'0')}:${String(min).padStart(2,'0')}`;
  return `T${time}${(time === oldTime && seconds) || ':00'}${zone ?? ''}`;
}

function _formatDisplay(iso, withTime) {
  const p = _parseISO(iso);
  if (!p) return '';
  const base = `${p.d} ${MONTH_NAMES[p.m]} ${p.y}`;
  if (!withTime) return base;
  return `${base} \u00b7 ${String(p.h).padStart(2,'0')}:${String(p.min).padStart(2,'0')}`;
}

export function createDatePicker({ value = '', onChange, className = '', testid, placeholder, withTime = false } = {}) {
  const _ph    = placeholder || (withTime ? '\u2014 date & time \u2014' : '\u2014 date \u2014');
  let _value   = value;
  let _handler = onChange || null;

  // ── Trigger ───────────────────────────────────────────────────────────────
  const trigger = document.createElement('div');
  trigger.className = 'sc-trigger dp-trigger' + (className ? ' ' + className : '');
  trigger.tabIndex  = 0;
  trigger.setAttribute('role', 'button');
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
  if (testid) trigger.dataset.testid = testid;

  const textSpan = document.createElement('span');
  textSpan.className = 'sc-trigger-text';
  trigger.appendChild(textSpan);

  const _updateLabel = () => {
    const disp = _formatDisplay(_value, withTime);
    textSpan.textContent = disp || _ph;
    trigger.classList.toggle('sc-trigger--empty', !disp);
    trigger.dataset.value = _value;
  };
  _updateLabel();

  // ── Calendar portal ───────────────────────────────────────────────────────
  let calEl = null;
  // Current calendar view (which month/year is shown) + drill-down level
  let _viewY = 0, _viewM = 0;
  let _calMode = 'days'; // 'days' | 'months' | 'years'

  // Pending selection — only used in withTime mode, reset on each open()
  let _pendY = null, _pendM = null, _pendD = null;
  let _pendH = 0, _pendMin = 0;
  const _close = () => {
    if (calEl) { calEl.remove(); calEl = null; }
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', _onOutside, true);
    document.removeEventListener('keydown',   _onEsc,     true);
    window.removeEventListener('scroll', _position, true);
    window.removeEventListener('resize', _position);
  };

  const _onOutside = e => {
    if (!trigger.contains(e.target) && !calEl?.contains(e.target)) _close();
  };
  const _onEsc = e => { if (e.key === 'Escape') { e.stopPropagation(); _close(); trigger.focus(); } };

  // Tab past either end of the popup closes it and continues from the trigger
  const _onTab = e => {
    if (e.key !== 'Tab') return;
    const stops = [...calEl.querySelectorAll('[tabindex="0"], button:not(:disabled), input')];
    if (e.target !== stops[e.shiftKey ? 0 : stops.length - 1]) return;
    _close();
    trigger.focus();
  };

  // Mouse acts on mousedown (keeps focus where it is); keyboard on Enter/Space, then focus is restored after the re-render
  const _focusStop = tid => (calEl?.querySelector(`[data-testid="${tid}"]:not(:disabled)`) ?? calEl?.querySelector('[tabindex="0"]'))?.focus();
  const _act = (el, fn) => {
    el.addEventListener('mousedown', e => { e.preventDefault(); fn(); });
    el.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); e.stopPropagation();
      const tid = el.dataset.testid;
      fn();
      if (calEl) _focusStop(/^dp-(day|cell|month-lbl)$/.test(tid) ? '' : tid);
    });
  };

  // A grid of buttons with one tab stop (the selected, else today's, else first) and arrow-key movement
  const _cell = (cell, label, selected) => {
    cell.setAttribute('role', 'button');
    cell.tabIndex = -1;
    cell.setAttribute('aria-pressed', String(!!selected));
    if (label) cell.setAttribute('aria-label', label);
  };
  const _rove = (grid, cols) => {
    const cells = [...grid.querySelectorAll('[role="button"]')];
    if (!cells.length) return;
    (cells.find(c => c.getAttribute('aria-pressed') === 'true')
      ?? cells.find(c => /--today\b/.test(c.className)) ?? cells[0]).tabIndex = 0;
    grid.addEventListener('keydown', e => {
      const i = cells.indexOf(document.activeElement);
      if (i < 0) return;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
      const j = step !== undefined ? i + step : e.key === 'Home' ? 0 : e.key === 'End' ? cells.length - 1 : null;
      if (j === null) return;
      e.preventDefault(); e.stopPropagation();
      const next = cells[Math.min(cells.length - 1, Math.max(0, j))];
      cells[i].tabIndex = -1; next.tabIndex = 0; next.focus();
    });
  };

  const _open = (viaKeyboard = false) => {
    if (calEl) { _close(); return; }

    const parsed = _parseISO(_value);
    const today  = new Date();
    _viewY   = parsed ? parsed.y : today.getFullYear();
    _viewM   = parsed ? parsed.m : today.getMonth();
    _calMode = 'days';

    // Initialise pending from current value
    _pendY   = parsed ? parsed.y   : null;
    _pendM   = parsed ? parsed.m   : null;
    _pendD   = parsed ? parsed.d   : null;
    _pendH   = parsed ? parsed.h   : 0;
    _pendMin = parsed ? parsed.min : 0;

    calEl = document.createElement('div');
    calEl.className = 'dp-cal' + (withTime ? ' dp-cal--dt' : '');
    calEl.dataset.testid = 'dp-cal';
    calEl.setAttribute('role', 'dialog');
    calEl.setAttribute('aria-label', withTime ? 'Choose date and time' : 'Choose date');
    trigger.setAttribute('aria-expanded', 'true');
    calEl.addEventListener('keydown', _onTab);
    document.body.appendChild(calEl);
    _renderCal();
    _position();
    if (viaKeyboard) _focusStop('');

    document.addEventListener('mousedown', _onOutside, true);
    document.addEventListener('keydown',   _onEsc,     true);
    // Popup is `position:fixed` — re-anchor on scroll (capture catches nested
    // scroll containers too, e.g. the builder panels) so it tracks the field.
    window.addEventListener('scroll', _position, true);
    window.addEventListener('resize', _position);
  };

  const _position = () => {
    if (!calEl) return;
    const rect    = trigger.getBoundingClientRect();
    const calW    = calEl.offsetWidth;
    const maxLeft = Math.max(4, window.innerWidth - calW - 4);
    calEl.style.left = Math.min(Math.max(rect.left, 4), maxLeft) + 'px';
    const calH = calEl.offsetHeight;
    if (rect.bottom + calH + 4 <= window.innerHeight) {
      calEl.style.top = (rect.bottom + 2) + 'px';
    } else {
      calEl.style.top = Math.max(4, rect.top - calH - 2) + 'px';
    }
  };

  // Shared header row: ‹ prev | clickable label (drill up a level) | next ›
  const _buildHeader = (labelText, onPrev, onNext, onLabelClick) => {
    const hdr = document.createElement('div');
    hdr.className = 'dp-hdr';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'dp-nav-btn';
    prevBtn.dataset.testid = 'dp-nav-prev';
    prevBtn.textContent = '\u2039';
    prevBtn.setAttribute('aria-label', 'Previous');
    _act(prevBtn, onPrev);

    const lbl = document.createElement('button');
    lbl.type = 'button';
    lbl.className = 'dp-month-lbl';
    lbl.dataset.testid = 'dp-month-lbl';
    lbl.textContent = labelText;
    lbl.disabled = !onLabelClick;
    if (onLabelClick) _act(lbl, onLabelClick);

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'dp-nav-btn';
    nextBtn.dataset.testid = 'dp-nav-next';
    nextBtn.textContent = '\u203a';
    nextBtn.setAttribute('aria-label', 'Next');
    _act(nextBtn, onNext);

    hdr.append(prevBtn, lbl, nextBtn);
    return hdr;
  };

  // ── Years grid — drill-down level 2 (top) ─────────────────────────────────
  const _renderYearsView = () => {
    const start = _viewY - 5;
    const end   = start + 11;
    calEl.appendChild(_buildHeader(`${start}\u2013${end}`,
      () => { _viewY -= 12; _renderCal(); },
      () => { _viewY += 12; _renderCal(); },
      null));

    const grid  = document.createElement('div');
    grid.className = 'dp-grid dp-grid--4col';
    grid.dataset.testid = 'dp-grid-4col';
    const todayY = new Date().getFullYear();
    const selY   = withTime ? _pendY : (_parseISO(_value)?.y ?? null);

    for (let y = start; y <= end; y++) {
      const cell = document.createElement('div');
      cell.className = 'dp-cell'
        + (y === todayY ? ' dp-cell--today' : '')
        + (y === selY   ? ' dp-cell--sel'   : '');
      cell.textContent = y;
      cell.dataset.testid = 'dp-cell';
      _cell(cell, '', y === selY);
      _act(cell, () => {
        _viewY   = y;
        _calMode = 'months';
        _renderCal();
      });
      grid.appendChild(cell);
    }
    _rove(grid, 4);
    calEl.appendChild(grid);
  };

  // ── Months grid — drill-down level 1 ──────────────────────────────────────
  const _renderMonthsView = () => {
    calEl.appendChild(_buildHeader(String(_viewY),
      () => { _viewY--; _renderCal(); },
      () => { _viewY++; _renderCal(); },
      () => { _calMode = 'years'; _renderCal(); }));

    const grid  = document.createElement('div');
    grid.className = 'dp-grid dp-grid--4col';
    grid.dataset.testid = 'dp-grid-4col';
    const today = new Date();
    const selParsed = withTime
      ? (_pendY !== null ? { y: _pendY, m: _pendM } : null)
      : _parseISO(_value);

    MONTH_ABBR.forEach((label, m) => {
      const cell    = document.createElement('div');
      const isToday = _viewY === today.getFullYear() && m === today.getMonth();
      const isSel   = selParsed && _viewY === selParsed.y && m === selParsed.m;
      cell.className = 'dp-cell'
        + (isToday ? ' dp-cell--today' : '')
        + (isSel   ? ' dp-cell--sel'   : '');
      cell.textContent = label;
      cell.dataset.testid = 'dp-cell';
      _cell(cell, `${MONTH_NAMES[m]} ${_viewY}`, isSel);
      _act(cell, () => {
        _viewM   = m;
        _calMode = 'days';
        _renderCal();
      });
      grid.appendChild(cell);
    });
    _rove(grid, 4);
    calEl.appendChild(grid);
  };

  // ── Day grid — default view ───────────────────────────────────────────────
  const _renderDaysView = () => {
    const y = _viewY, m = _viewM;
    const today  = new Date();
    const todayY = today.getFullYear();
    const todayM = today.getMonth();
    const todayD = today.getDate();

    // Selected day: date mode from _value; datetime mode from pending
    const selParsed = withTime
      ? (_pendY !== null ? { y: _pendY, m: _pendM, d: _pendD } : null)
      : _parseISO(_value);

    calEl.appendChild(_buildHeader(`${MONTH_NAMES[m]} ${y}`,
      () => { if (_viewM === 0) { _viewM = 11; _viewY--; } else { _viewM--; } _renderCal(); },
      () => { if (_viewM === 11) { _viewM = 0; _viewY++; } else { _viewM++; } _renderCal(); },
      () => { _calMode = 'months'; _renderCal(); }));

    // ── Day names row ─────────────────────────────────────────────────────────
    const dayNamesRow = document.createElement('div');
    dayNamesRow.className = 'dp-grid';
    for (const dn of DAY_NAMES) {
      const cell = document.createElement('div');
      cell.className = 'dp-dn';
      cell.textContent = dn;
      dayNamesRow.appendChild(cell);
    }
    calEl.appendChild(dayNamesRow);

    // ── Day grid ──────────────────────────────────────────────────────────────
    const grid = document.createElement('div');
    grid.className = 'dp-grid';

    const firstDay    = new Date(y, m, 1).getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();

    for (let i = 0; i < firstDay; i++) {
      const blank = document.createElement('div');
      blank.className = 'dp-day dp-day--blank';
      grid.appendChild(blank);
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const cell    = document.createElement('div');
      const isToday = y === todayY && m === todayM && d === todayD;
      const isSel   = selParsed && y === selParsed.y && m === selParsed.m && d === selParsed.d;
      cell.className = 'dp-day'
        + (isToday ? ' dp-day--today' : '')
        + (isSel   ? ' dp-day--sel'   : '');
      cell.textContent = d;
      cell.dataset.testid = 'dp-day';
      _cell(cell, `${d} ${MONTH_NAMES[m]} ${y}`, isSel);
      const _y = y, _m = m, _d = d;
      _act(cell, () => {
        if (!withTime) {
          // Date mode: commit immediately on day click
          _value = _toISO(_y, _m, _d);
          _updateLabel();
          if (_handler) _handler(_value);
          _close();
          trigger.focus();
        } else {
          // Datetime mode: update pending, re-render to show selection
          _pendY = _y; _pendM = _m; _pendD = _d;
          _renderCal();
        }
      });
      grid.appendChild(cell);
    }
    _rove(grid, 7);
    calEl.appendChild(grid);

    // ── Footer ────────────────────────────────────────────────────────────────
    const footer = document.createElement('div');
    footer.className = 'dp-footer';

    if (withTime) {
      // Time row: [HH] : [MM]
      const timeRow = document.createElement('div');
      timeRow.className = 'dp-time-row';

      const hInp = document.createElement('input');
      hInp.type = 'number'; hInp.min = '0'; hInp.max = '23'; hInp.step = '1';
      hInp.className = 'dp-time-inp';
      hInp.value = String(_pendH).padStart(2, '0');
      hInp.addEventListener('mousedown', e => e.stopPropagation());
      hInp.addEventListener('input', () => {
        _pendH = Math.min(23, Math.max(0, parseInt(hInp.value, 10) || 0));
      });
      hInp.addEventListener('blur', () => { hInp.value = String(_pendH).padStart(2, '0'); });

      const sep = document.createElement('span');
      sep.className = 'dp-time-sep'; sep.textContent = ':';

      const minInp = document.createElement('input');
      minInp.type = 'number'; minInp.min = '0'; minInp.max = '59'; minInp.step = '1';
      minInp.className = 'dp-time-inp';
      minInp.value = String(_pendMin).padStart(2, '0');
      minInp.addEventListener('mousedown', e => e.stopPropagation());
      minInp.addEventListener('input', () => {
        _pendMin = Math.min(59, Math.max(0, parseInt(minInp.value, 10) || 0));
      });
      minInp.addEventListener('blur', () => { minInp.value = String(_pendMin).padStart(2, '0'); });

      timeRow.append(hInp, sep, minInp);
      footer.appendChild(timeRow);

      const setBtn = document.createElement('button');
      setBtn.type = 'button';
      setBtn.className = 'dp-footer-btn dp-footer-btn--set';
      setBtn.textContent = 'Set';
      setBtn.disabled = _pendY === null;
      _act(setBtn, () => {
        if (_pendY === null) return;
        _value = _toISO(_pendY, _pendM, _pendD) + _withTime(_value, _pendH, _pendMin);
        _updateLabel();
        if (_handler) _handler(_value);
        _close();
        trigger.focus();
      });

      const clearDtBtn = document.createElement('button');
      clearDtBtn.type = 'button';
      clearDtBtn.className = 'dp-footer-btn dp-footer-btn--clear';
      clearDtBtn.textContent = 'Clear';
      _act(clearDtBtn, () => {
        _value = '';
        _updateLabel();
        if (_handler) _handler('');
        _close();
        trigger.focus();
      });

      footer.append(setBtn, clearDtBtn);

    } else {
      // Date-only footer: Today / Clear
      const todayBtn = document.createElement('button');
      todayBtn.type = 'button';
      todayBtn.className = 'dp-footer-btn';
      todayBtn.textContent = 'Today';
      _act(todayBtn, () => {
        _value = _toISO(todayY, todayM, todayD);
        _updateLabel();
        if (_handler) _handler(_value);
        _close();
        trigger.focus();
      });

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'dp-footer-btn dp-footer-btn--clear';
      clearBtn.textContent = 'Clear';
      _act(clearBtn, () => {
        _value = '';
        _updateLabel();
        if (_handler) _handler('');
        _close();
        trigger.focus();
      });

      footer.append(todayBtn, clearBtn);
    }

    calEl.appendChild(footer);
  };

  const _renderCal = () => {
    calEl.innerHTML = '';
    if (_calMode === 'years')       _renderYearsView();
    else if (_calMode === 'months') _renderMonthsView();
    else                            _renderDaysView();
    setTimeout(_position, 0);
  };

  trigger.addEventListener('click', e => _open(e.detail === 0));
  trigger.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); _open(true); }
    if (e.key === 'Escape') _close();
  });

  // Programmatic setter — calls onChange so state updates (used in tests)
  trigger._dpSetValue = (v) => {
    _value = v || '';
    _updateLabel();
    if (_handler) _handler(_value);
  };

  // ── Public API ────────────────────────────────────────────────────────────
  return {
    el: trigger,
    getValue() { return _value; },
    setValue(v) {
      _value = v || '';
      _updateLabel();
    },
  };
}
