import { AnswerTypeSection } from '../base-section.js';
import { ANSWER_TYPE_SECTIONS } from '../registry.js';
import { NUMERIC_TYPES } from '../data.js';

function _numField(lbl, tid, initVal, onInput) {
  const fw  = document.createElement('div');
  fw.className = 'at-modal-num-field';
  const la  = document.createElement('label');
  la.className   = 'at-modal-num-lbl';
  la.textContent = lbl;
  const inp = document.createElement('input');
  inp.type           = 'number';
  inp.step           = 'any';
  inp.className      = 'at-modal-num-inp';
  inp.dataset.testid = tid;
  inp.value          = initVal;
  inp.placeholder    = '\u2014';
  inp.oninput = () => onInput(inp.value);
  fw.append(la, inp);
  return fw;
}

class NumericSection extends AnswerTypeSection {
  isVisible(type) { return NUMERIC_TYPES.has(type); }

  build(pending) {
    const section = document.createElement('div');
    section.className = 'at-modal-sub';

    const numericHdr = document.createElement('div');
    numericHdr.className        = 'at-modal-sub-lbl';
    numericHdr.textContent      = 'Numeric constraints:';
    numericHdr.dataset.tipTitle = 'Numeric constraints';
    numericHdr.dataset.tipBody  = 'Sets the allowed value range. Violations show an error badge in preview and are enforced in QR export.';
    numericHdr.dataset.tipFhir  = 'item.extension[minValue] / item.extension[maxValue]';
    numericHdr.dataset.tipSpec  = 'R4';

    const numericGrid = document.createElement('div');
    numericGrid.className = 'at-modal-num-grid';
    numericGrid.appendChild(_numField('Min', 'min-value-input', pending.draftMinValue, v => { pending.draftMinValue = v; }));
    numericGrid.appendChild(_numField('Max', 'max-value-input', pending.draftMaxValue, v => { pending.draftMaxValue = v; }));

    // ── Max decimal places (decimal only) ────────────────────────────────────
    const decPlacesField = _numField('Decimal places', 'max-decimal-places-input',
      pending.draftMaxDecimalPlaces, v => { pending.draftMaxDecimalPlaces = v; });
    decPlacesField.dataset.tipTitle = 'Max decimal places';
    decPlacesField.dataset.tipBody  = 'Maximum number of digits after the decimal point. Violations show an error in preview.';
    decPlacesField.dataset.tipFhir  = 'item.extension[maxDecimalPlaces].valueInteger';
    decPlacesField.dataset.tipSpec  = 'R4';
    const decInp = decPlacesField.querySelector('input');
    decInp.min = '0';
    decInp.step = '1';
    decPlacesField.style.display = pending.draftType === 'decimal' ? 'flex' : 'none';
    numericGrid.appendChild(decPlacesField);

    // Track the element so onTypeChange can toggle visibility
    this._decPlacesField = decPlacesField;

    // ── "Render as slider" toggle + step field ───────────────────────────────
    const sliderRow = document.createElement('div');
    sliderRow.className = 'at-modal-slider-row';

    const sliderChk = document.createElement('input');
    sliderChk.type           = 'checkbox';
    sliderChk.dataset.testid = 'slider-toggle';
    sliderChk.checked        = pending.draftSliderStep !== '';

    const sliderChkLbl = document.createElement('label');
    sliderChkLbl.className        = 'at-modal-slider-lbl';
    sliderChkLbl.textContent      = 'Render as slider';
    sliderChkLbl.dataset.tipTitle = 'Slider';
    sliderChkLbl.dataset.tipBody  = 'Renders the numeric input as a range slider. The step value sets the slider increment. Exported as questionnaire-sliderStepValue, always a whole number: a decimal step is rounded. R4 and R4B allow it only on an integer item and omit it elsewhere; R5 keeps it on any item. The local validator flags both.';
    sliderChkLbl.dataset.tipFhir  = 'item.extension[questionnaire-sliderStepValue].valueInteger';
    sliderChkLbl.dataset.tipSpec  = 'R4';

    const stepWrap = _numField('Step', 'slider-step-input',
      pending.draftSliderStep !== '' ? pending.draftSliderStep : '1',
      v => { pending.draftSliderStep = v; });
    stepWrap.style.display = sliderChk.checked ? 'flex' : 'none';

    sliderChk.onchange = () => {
      if (sliderChk.checked) {
        if (!pending.draftSliderStep) pending.draftSliderStep = '1';
        pending.draftSliderOff = false;
        stepWrap.querySelector('input').value = pending.draftSliderStep;
        stepWrap.style.display = 'flex';
      } else {
        pending.draftSliderStep = '';
        pending.draftSliderOff  = true;
        stepWrap.style.display  = 'none';
      }
    };

    sliderRow.append(sliderChk, sliderChkLbl, stepWrap);

    const numericHint = document.createElement('div');
    numericHint.className   = 'at-modal-num-hint';
    numericHint.textContent = 'Min / Max set HTML constraints and show error badge in the preview.';

    section.append(numericHdr, numericGrid, sliderRow, numericHint);
    return section;
  }

  commit(pending, node, _questDoc, _answerStore) {
    if (NUMERIC_TYPES.has(node.itemType)) {
      const _pf    = s => { const n = parseFloat(s); return isNaN(n) ? undefined : n; };
      const _pi    = s => { const n = parseInt(s, 10); return isNaN(n) ? undefined : n; };
      const _round = node.itemType === 'integer';
      const minV   = _pf(pending.draftMinValue);
      const maxV   = _pf(pending.draftMaxValue);
      const stepV  = _pf(pending.draftSliderStep);
      const decP   = _pi(pending.draftMaxDecimalPlaces);
      const newMin = minV !== undefined && _round ? Math.round(minV) : minV;
      const newMax = maxV !== undefined && _round ? Math.round(maxV) : maxV;
      // An edited bound follows the item type again instead of the imported value[x] kind
      if (newMin !== node._minValue) delete node._minValueType;
      if (newMax !== node._maxValue) delete node._maxValueType;
      delete node._minValueRaw; delete node._maxValueRaw;
      if (newMin !== undefined) node._minValue = newMin; else delete node._minValue;
      if (newMax !== undefined) node._maxValue = newMax; else delete node._maxValue;
      if (stepV !== undefined && stepV > 0) { node._sliderStep = _round ? Math.round(stepV) : stepV; node._itemControl = 'slider'; } else { if ((node._sliderStep !== undefined || pending.draftSliderOff) && node._itemControl === 'slider') delete node._itemControl; delete node._sliderStep; } // a slider imported without a step stays
      if ((node.itemType === 'decimal' || node.itemType === 'quantity') && decP !== undefined && decP >= 0) node._maxDecimalPlaces = decP; else delete node._maxDecimalPlaces;
    } else {
      delete node._minValue;
      delete node._maxValue;
      delete node._minValueType;
      delete node._maxValueType;
      delete node._sliderStep;
      delete node._maxDecimalPlaces;
      if (node._itemControl === 'slider') delete node._itemControl; // the slider belongs to the numeric types
    }
  }

  onTypeChange(type) {
    if (this._decPlacesField) {
      this._decPlacesField.style.display = type === 'decimal' ? 'flex' : 'none';
    }
  }

  initPending(node) {
    return {
      draftMinValue:          node._minValue          !== undefined ? String(node._minValue)          : '',
      draftMaxValue:          node._maxValue          !== undefined ? String(node._maxValue)          : '',
      draftSliderOff:         false,
      draftSliderStep:        node._sliderStep        !== undefined ? String(node._sliderStep)        : '',
      draftMaxDecimalPlaces:  node._maxDecimalPlaces  !== undefined ? String(node._maxDecimalPlaces)  : '',
    };
  }
}

ANSWER_TYPE_SECTIONS.push(new NumericSection());
