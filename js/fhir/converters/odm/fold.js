// ── What this builder wrote as several items, as the one question it is again (see answers.js) ──
// foldAnswers(odm, note) → { odm, parts, used }: the model with the parts taken into their questions; parts: item OID → { of, code?, free? }
// for the formulas that read them; used: the definitions that only serve the parts, as `method:OID` and `condition:OID`.
// Parts that say something the one question has no place for stay questions of their own.
import { ALIAS, boxLabel, isWebAddress, limitIn, markOfMethod, markOfTexts, notChosen, saidIn, tight } from './answers.js';
import { isFhirPath, isXPath, xpathOf, bindOids } from './expression.js';
import { quoted } from './rules.js';
import { linkIdsOf, refText } from './xpath.js';

const sameText = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const CHANGED = 'Something of it was changed, moved or copied in the file';
/** An item with nothing but its texts and the alias of its part; checks and a description are looked at apart. */
const isPlain = (d, types) => types.includes(d.dataType.toLowerCase()) && !d.codeListOid && !d.units.length && d.aliases.length === 1 && !Object.keys(d.attrs ?? {}).length && d.length === undefined && d.significantDigits === undefined;

export function foldAnswers(model, note) {
  const odm = { ...model, items: new Map(model.items), itemGroups: new Map(model.itemGroups), codeLists: new Map(model.codeLists) };
  const parts = new Map();
  const used = [];
  const kept = new Set(); // questions whose parts stay apart
  const uses = new Map();
  for (const g of odm.itemGroups.values()) for (const r of g.itemRefs) uses.set(r.oid, (uses.get(r.oid) ?? 0) + 1);
  const told = (context) => new Map([...odm.items].map(([oid, i]) => [oid, saidIn(i.aliases, context)]).filter(([, said]) => typeof said?.question === 'string'));
  const optionsSaid = new Map([...told(ALIAS.option)].filter(([, said]) => typeof said.code === 'string'));
  const othersSaid = told(ALIAS.other);
  const optionOf = (oid) => optionsSaid.get(oid);
  const otherOf = (oid) => othersSaid.get(oid);
  const formulas = [...odm.methods.values(), ...odm.conditions.values(), ...[...odm.items.values()].flatMap((i) => i.rangeChecks)].filter((d) => d.formal.length);
  /** Does an XPath compare the question with the option that stands for a free answer? The builder has no such code. */
  const asksFor = (oid, code, except) => formulas.some((d) => d !== except && d.formal.some((f) => {
    if (!isXPath(f)) return false;
    const bound = tight(bindOids(f.text, (id) => (id === oid ? '\u0000' : undefined)).replaceAll('${\u0000}', '\u0000').replaceAll(`\${${oid}}`, '\u0000')).replace(/('[^']*'|"[^"]*")|[()]/g, (_, text) => text ?? '');
    return [`'${code}'`, `"${code}"`].some((v) => ['=', '!=', ','].some((op) => bound.includes(`\u0000${op}${v}`) || bound.includes(`${v}${op}\u0000`)));
  }));
  const apart = (question, oids, why) => {
    kept.add(question);
    note('warning', oids[0], `${oids.map((o) => `"${o}"`).join(', ')} ${oids.length > 1 ? 'were parts' : 'was a part'} of the answer of "${question}". ${why}, so ${oids.length > 1 ? 'each is' : 'it is'} a question of its own.`);
  };
  const unedited = (d, said) => said.was === markOfTexts(d.question);

  // ── the free answer ──
  const others = new Map(); // question → { oid, code, label }
  const copies = (question) => [...othersSaid].filter(([oid, said]) => said.question === question && uses.get(oid)).length;
  const takeOther = (refs, before) => refs.filter((r) => {
    const said = otherOf(r.oid);
    if (!said) return true;
    const text = odm.items.get(r.oid);
    const main = odm.items.get(said.question);
    const mainRef = refs.find((x) => x.oid === said.question);
    const boxes = before.filter((x) => optionOf(x.oid)?.question === said.question);
    const box = boxes.find((x) => optionOf(x.oid).code === said.code);
    const list = odm.codeLists.get(main?.codeListOid);
    const entry = list?.items.find((x) => x.coded === said.code);
    const asked = box ? [refText(box.oid), "'true'"] : [refText(said.question), quoted(said.code ?? '')];
    const condition = odm.conditions.get(r.conditionOid);
    const formula = condition && xpathOf(condition)?.text;
    const listed = said.code !== undefined;
    const asWritten = listed ? !!formula && tight(formula) === tight(notChosen(...asked)) : r.conditionOid === mainRef?.conditionOid && !r.mandatory;
    const bare = isPlain(text, ['text', 'string']) && !text.rangeChecks.length && !text.description.length && !r.methodOid && uses.get(r.oid) === 1 && copies(said.question) === 1;
    const inList = listed ? (!boxes.length || !!box) && !!entry : isWebAddress(list?.external?.href);
    const why = kept.has(said.question) ? 'The other parts stay questions too' : !main ? 'That question is not in the file any more' : !mainRef || !inList ? 'The option for it is not beside it any more'
      : !bare || !asWritten || entry?.aliases.length || entry?.rank !== undefined ? CHANGED
        : listed && !box && asksFor(said.question, said.code, condition) ? 'A formula asks whether that option was chosen' : null;
    if (why) { apart(said.question, [r.oid], why); return true; }
    if (listed && r.mandatory && !mainRef.mandatory) note('info', r.oid, `"${r.oid}" has to be answered in the file; here it is the free answer of "${said.question}", which has not.`);
    others.set(said.question, { oid: r.oid, code: said.code, label: entry?.decode.length && unedited(text, said) ? entry.decode : text.question });
    if (listed) used.push(`condition:${r.conditionOid}`);
    parts.set(r.oid, { of: said.question });
    return false;
  });

  // ── an item per option ──
  /** Is an option chosen by the formula this builder wrote for it, or by none? */
  const chosenAsWritten = (r, said) => {
    const method = odm.methods.get(r.methodOid);
    return r.methodOid === undefined ? said.calc === undefined : !!method && markOfMethod(method) === said.calc;
  };
  const takeOptions = (refs) => {
    const of = new Map(); // question → its options, as [ref, code]
    for (const r of refs) { const said = optionOf(r.oid); if (said) of.set(said.question, [...(of.get(said.question) ?? []), [r, said.code]]); }
    let out = refs;
    for (const [question, options] of of) {
      const [[first]] = options;
      const all = options.map(([r]) => odm.items.get(r.oid));
      const said = all.map((d) => optionOf(d.oid));
      const inFile = odm.items.get(question);
      const main = inFile ?? { oid: question, name: question, dataType: 'text', question: [], description: [], aliases: [], units: [], attrs: {}, rangeChecks: [], codeListOid: undefined };
      const listed = main.aliases.filter((a) => a.context === ALIAS.options).flatMap((a) => saidIn([a], ALIAS.options) ?? [null]);
      const written = listed.length && listed.every((o) => Array.isArray(o) && o.every((v) => typeof v === 'string')) ? listed : null; // the options as they were exported
      const head = written ? all.find((d) => d.oid === written[0]?.[1]) : all[0]; // its description and checks are those of the question
      const was = odm.codeLists.get(main.codeListOid);
      const entryOf = (code) => was?.items.find((x) => x.coded === code);
      const codes = options.map(([, code]) => code);
      const elsewhere = [...optionsSaid].some(([oid, s]) => s.question === question && uses.get(oid) && !options.some(([r]) => r.oid === oid));
      const whole = all.every((d, i) => isPlain(d, ['boolean']) && uses.get(d.oid) === 1 && !options[i][0].mandatory && options[i][0].conditionOid === first.conditionOid && chosenAsWritten(options[i][0], said[i])
          && (d === head || (!d.rangeChecks.length && !d.description.length)) && d.rangeChecks.every((c) => !c.values.length))
        && new Set(codes).size === codes.length && (!was || (!was.external && codes.every(entryOf) && new Set(was.items.map((x) => x.coded)).size === was.items.length));
      if (!inFile && said.some((s) => s.calc !== undefined)) { apart(question, all.map((d) => d.oid), `The definition of "${question}" with its calculation is not in the file any more`); continue; }
      if (!whole || elsewhere || kept.has(question) || uses.get(question)) { apart(question, all.map((d) => d.oid), CHANGED); continue; }
      if (!inFile) note('warning', question, `The definition of "${question}" is not in the file any more: it is made from its options, without what only the definition said (codes, starting values and the like).`);

      const { text, labels } = relabel(main.question, codes.map((code) => entryOf(code)?.decode ?? []), all.map((d) => d.question), all.map((d, i) => !entryOf(codes[i]) || !unedited(d, said[i])), !!inFile);
      const made = codes.map((code, i) => { const old = entryOf(code); return { ...(old ?? { coded: code, order: Infinity, aliases: [] }), decode: labels[i], enumerated: !!old?.enumerated && !labels[i].length }; });
      const known = new Set(written?.map(([code]) => code) ?? was?.items.map((x) => x.coded));
      const before = written?.map(([code]) => code).filter((code) => codes.includes(code));
      let items = made;
      if (was && sameText(before, codes)) items = was.items.flatMap((x) => made.find((o) => o.coded === x.coded) ?? (known.has(x.coded) ? [] : [x])); // in the order of the list, with what was added to it
      else was?.items.forEach((x, i) => { if (!known.has(x.coded)) items.splice(items.findIndex((o) => o.coded === was.items[i - 1]?.coded) + 1, 0, x); });
      const lost = [...known].filter((code) => !codes.includes(code));
      if (lost.length) note('info', question, `${lost.map((c) => `"${c}"`).join(', ')} ${lost.length > 1 ? 'have' : 'has'} no item in the file any more, so ${lost.length > 1 ? 'they are' : 'it is'} no option of "${question}".`);
      const same = was && sameText(items, was.items);
      const listKey = same ? main.codeListOid : `${main.codeListOid ?? `CL.${question}`}\u0000${question}`;
      if (!same) odm.codeLists.set(listKey, { oid: main.codeListOid ?? `CL.${question}`, name: question, dataType: 'text', external: null, attrs: {}, ...was, items });

      const limits = { required: false };
      const refsOf = (written?.map(([, oid]) => oid) ?? all.map((d) => d.oid)).map(refText);
      const checks = (head ?? main).rangeChecks;
      if (inFile && head && !sameText(main.rangeChecks, head.rangeChecks)) note('info', question, `The checks of "${question}" and "${head.oid}" are not the same in the file: those of "${head.oid}" are used.`);
      const rangeChecks = checks.filter((c) => {
        const limit = !c.values.length && c.formal.length === 1 && isXPath(c.formal[0]) && c.softHard.toLowerCase() === 'hard' ? limitIn(c.formal[0].text, c.messages.length === 1 ? c.messages[0].text : '', refsOf) : null;
        if (limit?.any) { limits.required = true; return limit.worded; }
        if (limit?.min !== undefined) limits.min = Math.max(limit.min, limits.min ?? 0);
        if (limit?.max !== undefined) limits.max = Math.min(limit.max, limits.max ?? Infinity);
        return !limit;
      });
      const description = head && (!inFile || markOfTexts(head.description) !== (optionOf(head.oid).help ?? markOfTexts([]))) ? head.description : main.description;
      odm.items.set(question, { ...main, question: text, description, rangeChecks, codeListOid: listKey, repeats: true, limits, optionOids: Object.fromEntries(options.map(([r, code]) => [code, r.oid])), partNames: Object.fromEntries(all.map((d) => [d.oid, d.name])) });
      for (const [r, code] of options) { parts.set(r.oid, { of: question, code }); if (r.methodOid) used.push(`method:${r.methodOid}`); }
      const taken = new Set(options.map(([r]) => r.oid));
      out = out.flatMap((r) => (r === first ? [{ ...first, oid: question, methodOid: undefined, mandatory: limits.required }] : taken.has(r.oid) ? [] : [r]));
    }
    return out;
  };

  // ── a question asked again and again ──
  const once = (groupOid) => odm.forms.reduce((n, f) => n + f.itemGroupRefs.filter((r) => r.oid === groupOid).length, 0) === 1;
  const gone = new Set();
  const takeEntries = (form) => {
    const refs = [];
    for (const ref of form.itemGroupRefs) {
      const g = odm.itemGroups.get(ref.oid);
      const said = g && saidIn(g.aliases, ALIAS.repeats);
      if (!said) { refs.push(ref); continue; }
      const [r] = g.itemRefs;
      const d = odm.items.get(r?.oid);
      const single = g.repeating && g.itemRefs.length === 1 && !!d && uses.get(r.oid) === 1 && once(g.oid);
      const repeated = (own) => { odm.items.set(r.oid, { ...d, repeats: true, ...own }); };
      if (single && said.in === undefined) { repeated(); odm.itemGroups.set(g.oid, { ...g, repeating: false }); refs.push(ref); continue; }
      const host = form.itemGroupRefs.find((x) => x.oid === said.in && x !== ref);
      const own = ref.conditionOid !== host?.conditionOid ? ref.conditionOid : undefined;
      const plain = !g.description.length && g.aliases.length === 1 && !Object.keys(g.attrs ?? {}).length;
      const sameTime = !host?.conditionOid ? !(own && r?.conditionOid) : ref.conditionOid === host.conditionOid;
      if (!single || !host || !once(said.in) || !plain || !sameTime) {
        note('warning', ref.oid, `The group "${ref.oid}" held the answers of one question. It or the group beside it was changed, moved or copied in the file, so it is a group of its own.`);
        refs.push(ref);
        continue;
      }
      repeated({ entries: g.oid, ...(g.name !== d.name ? { entriesName: g.name } : {}) });
      const between = form.itemGroupRefs.slice(form.itemGroupRefs.indexOf(host) + 1, form.itemGroupRefs.indexOf(ref));
      if (form.itemGroupRefs.indexOf(host) > form.itemGroupRefs.indexOf(ref) || !between.every((x) => saidIn(odm.itemGroups.get(x.oid)?.aliases ?? [], ALIAS.repeats)?.in === said.in)) note('info', ref.oid, `The group "${g.oid}" was moved in the file: its question stays at its place in "${host.oid}".`);
      const into = odm.itemGroups.get(host.oid);
      const at = said.after === undefined ? 0 : into.itemRefs.findIndex((x) => x.oid === said.after) + 1 || into.itemRefs.length;
      odm.itemGroups.set(host.oid, { ...into, itemRefs: [...into.itemRefs.slice(0, at), { ...r, mandatory: said.required ? r.mandatory && ref.mandatory : r.mandatory || ref.mandatory, conditionOid: r.conditionOid ?? own }, ...into.itemRefs.slice(at)] });
      gone.add(g.oid);
    }
    return { ...form, itemGroupRefs: refs };
  };

  for (const g of [...odm.itemGroups.values()]) {
    if (!g.itemRefs.some((r) => optionOf(r.oid) || otherOf(r.oid))) continue;
    odm.itemGroups.set(g.oid, { ...g, itemRefs: takeOther(takeOptions(g.itemRefs), g.itemRefs) });
  }
  for (const [question, { oid, code, label }] of others) {
    const main = odm.items.get(question);
    const list = odm.codeLists.get(main.codeListOid);
    const listKey = `${main.codeListOid}\u0000free ${question}`;
    if (code !== undefined) odm.codeLists.set(listKey, { ...list, items: list.items.filter((x) => x.coded !== code) });
    const box = [...parts].find(([, p]) => p.of === question && p.code === code && code !== undefined);
    if (box) parts.set(box[0], { of: question, code, free: true });
    odm.items.set(question, { ...main, ...(code !== undefined ? { codeListOid: listKey } : {}), open: { oid, label }, partNames: { ...main.partNames, [oid]: odm.items.get(oid).name } });
  }
  odm.forms = odm.forms.map(takeEntries);
  for (const oid of gone) odm.itemGroups.delete(oid);

  // a formula that names a question whose parts stay apart finds no answer: the XPath beside it reads the parts
  if (kept.size) {
    const usable = (d) => {
      const xpath = d.formal.some(isXPath);
      const formal = d.formal.filter((f) => !(xpath && isFhirPath(f) && linkIdsOf(f.text)?.some((id) => kept.has(id))));
      return formal.length === d.formal.length ? d : { ...d, formal };
    };
    for (const kind of ['methods', 'conditions']) odm[kind] = new Map([...odm[kind]].map(([oid, d]) => [oid, usable(d)]));
    for (const [oid, i] of odm.items) if (i.rangeChecks.length) odm.items.set(oid, { ...i, rangeChecks: i.rangeChecks.map(usable) });
  }
  return { odm, parts, used };
}

/** The text of the question and of its options, after the items `Question: Option` may have been edited. `edited`: which of them were;
 *  the others are as the question and its code list say now. `hasQuestion`: the question itself is in the file. */
function relabel(question, decodes, shown, edited, hasQuestion) {
  const inLang = (texts, lang) => texts.find((t) => t.lang === lang)?.text;
  const first = (texts) => texts[0]?.text ?? '';
  const langs = [...new Set(shown.flatMap((texts) => texts.map((t) => t.lang)))];
  const text = [...question];
  const labels = decodes.map((d) => [...d]);
  const put = (texts, lang, value) => { const at = texts.findIndex((t) => t.lang === lang); if (at < 0) texts.push({ lang, text: value }); else texts[at] = { lang, text: value }; };
  for (const lang of langs) {
    const now = shown.map((texts) => inLang(texts, lang));
    const optionText = (i) => inLang(decodes[i], lang) ?? first(decodes[i]);
    let asked = inLang(question, lang) ?? first(question);
    const as = (i) => (asked ? boxLabel(asked, optionText(i)) : optionText(i));
    if (now.every((t, i) => !edited[i] || t === undefined || t === as(i))) continue;
    // the same words before every option, none of them the old ones: the question was renamed, or it was before the options were
    if (!asked || now.every((t) => t !== undefined && !t.startsWith(`${asked}: `))) {
      const [one] = now;
      const heads = one === undefined ? [] : [...one.matchAll(/: /g)].map((m) => one.slice(0, m.index)).reverse().filter((h) => now.every((t) => t?.startsWith(`${h}: `)));
      const fits = (h) => now.filter((t, i) => t.slice(h.length + 2) === optionText(i)).length;
      const [head] = heads.sort((a, b) => fits(b) - fits(a));
      if (head && (asked || !hasQuestion || fits(head))) { if (edited.every(Boolean)) put(text, lang, head); asked = head; }
    }
    now.forEach((t, i) => { if (edited[i] && t !== undefined && t !== as(i)) put(labels[i], lang, asked && t.startsWith(`${asked}: `) ? t.slice(asked.length + 2) : t); });
  }
  return { text, labels };
}
