// محرر القيود شبه Excel: يُستخدم في صفحة القيود الجديدة وفي نافذة تعديل قيد محفوظ
//   كل قيد: تاريخ، بيان، نوع، وأسطر. كل سطر: حساب، مدين/دائن، طرف، فاتورة، ضريبة، مشروع، مركز، معدة، بيان
import { rpc } from '../../shared/sb.js';
import { h, fmt, store, modal, icon, toast } from '../../shared/ui.js';
import { picker, ENTRY_TYPES, TAX_CATEGORIES, today, parseAcc, rememberPartyAccount } from './lookups.js';
import { invKey } from '../../shared/invkey.js';

export const num = (v) => { const n = Number(String(v ?? '').replace(/,/g, '').trim()); return isFinite(n) ? n : 0; };
export const round2 = (n) => Math.round(n * 100) / 100;
export const emptyLine = () => ({ account_id: null, debit: '', credit: '', party_id: null, employee_id: null, project_id: null, cost_center_id: null,
  equipment_id: null, item_id: null, description: '', invoice_no: '', invoice_date: '', due_date: '', tax_base: '', tax_category: '' });
export const emptyEntry = (date) => ({ entry_date: date || today(), description: '', entry_type: 'regular', lines: [emptyLine(), emptyLine()] });

export function entryDiff(e) {
  const d = e.lines.reduce((s, l) => s + num(l.debit), 0);
  const c = e.lines.reduce((s, l) => s + num(l.credit), 0);
  return { d: round2(d), c: round2(c), diff: round2(d - c) };
}

// تحويل سطر محفوظ (من v_lines) إلى سطر في المحرر
export function lineFromSaved(l) {
  return { account_id: l.account_id, debit: Number(l.debit) ? String(l.debit) : '', credit: Number(l.credit) ? String(l.credit) : '',
    party_id: l.party_id, employee_id: l.employee_id, project_id: l.project_id, cost_center_id: l.cost_center_id, equipment_id: l.equipment_id,
    item_id: l.item_id || null, description: l.line_description || '', invoice_no: l.invoice_no || '', invoice_date: l.invoice_date || '', due_date: l.due_date || '',
    tax_base: l.tax_base ? String(l.tax_base) : '', tax_category: l.tax_category && l.tax_category !== 'standard' ? l.tax_category : '',
    _saved: true };   // سطر محفوظ: النقل التلقائي لا يغيّر طرفه ولا رقم فاتورته ولا تاريخها (ملاحظة 25)
}

// أعمدة الصفحة. يمكن للمستخدم إخفاء الاختيارية منها، وتظهر تلقائيًا إذا احتوت بيانات أو تطلّبها حساب في الصفحة
export const OPT_COLS = [['party', 'الطرف'], ['inv', 'رقم الفاتورة'], ['invdate', 'تاريخ الفاتورة'], ['due', 'الاستحقاق'], ['tax', 'الضريبة'],
  ['project', 'المشروع'], ['cc', 'مركز التكلفة'], ['eq', 'المعدة'], ['item', 'البند'], ['note', 'بيان السطر']];
const COLS = [['no', 'القيد'], ['desc', 'البيان'], ['acc', 'الحساب'], ['dr', 'مدين'], ['cr', 'دائن'], ...OPT_COLS, ['del', '']];
const COLS_KEY = 'erp-je-hidden-cols';
export const hiddenCols = () => { const v = store.get(COLS_KEY, []); return Array.isArray(v) ? v : []; };

// نافذة اختيار الأعمدة الظاهرة
export function chooseColumns(onDone) {
  const hidden = new Set(hiddenCols());
  const m = modal({ title: 'الأعمدة الظاهرة', size: 'narrow' });
  m.body.append(h('p', { class: 'notice', style: { marginBottom: '12px' } }, 'العمود المخفي يظهر تلقائيًا إذا احتوى بيانات، أو إذا تطلّبه حساب في الصفحة.'),
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, OPT_COLS.map(([k, t]) => {
      const c = h('input', { type: 'checkbox', checked: !hidden.has(k) });
      c.addEventListener('change', () => { if (c.checked) hidden.delete(k); else hidden.add(k); });
      return h('label', { class: 'check' }, c, t);
    })));
  m.foot.append(h('button', { class: 'btn primary', onclick: () => { store.set(COLS_KEY, [...hidden]); m.close(); onDone?.(); } }, 'حفظ'),
    h('button', { class: 'btn', onclick: () => { store.set(COLS_KEY, []); m.close(); onDone?.(); } }, 'إظهار الكل'));
}

// إضافة طرف سريعة من داخل القيد: الاسم والنوع والرقم الضريبي، وتُنشأ له بطاقة في العملاء والموردين
export function quickAddParty(lk, { kind = 'supplier', name = '' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({ title: 'إضافة طرف جديد', size: 'narrow', onClose: () => { if (!done) resolve(null); } });
    const nm = h('input', { class: 'input', value: name, placeholder: 'اسم المورد أو العميل' });
    const type = h('select', { class: 'input' }, [['supplier', 'مورد'], ['customer', 'عميل'], ['both', 'مورد وعميل']].map(([v, t]) => h('option', { value: v, selected: v === kind }, t)));
    const tax = h('input', { class: 'input', dir: 'ltr', inputmode: 'numeric', maxlength: 15, placeholder: '15 رقمًا (اختياري)' });
    const err = h('p', { class: 'notice bad', style: { display: 'none', marginTop: '10px' } });
    m.body.append(h('div', { class: 'form-grid' },
      h('div', { class: 'field wide' }, h('label', {}, 'الاسم', h('span', { class: 'req' }, '*')), nm),
      h('div', { class: 'field' }, h('label', {}, 'النوع'), type),
      h('div', { class: 'field' }, h('label', {}, 'الرقم الضريبي'), tax)),
      h('p', { class: 'muted', style: { marginTop: '10px', fontSize: 'calc(12px * var(--fs, 1))' } }, 'يتولّد الكود تلقائيًا، وتُستكمل باقي البيانات لاحقًا من شاشة العملاء والموردين.'), err);
    const save = async () => {
      err.style.display = 'none';
      try {
        const t = type.value;
        const r = await rpc('quick_add_party', { p_name: nm.value, p_customer: t !== 'supplier', p_supplier: t !== 'customer', p_tax: tax.value || null }, 'accounting');
        const o = lk.addParty({ id: r.id, code: r.code, name: r.name, is_customer: t !== 'supplier', is_supplier: t !== 'customer', tax_number: tax.value || null });
        done = true; m.close(); toast(`أُضيف ${r.code} — ${r.name}`, 'ok'); resolve(o);
      } catch (x) { err.textContent = x.message; err.style.display = ''; }
    };
    [nm, tax].forEach((i) => i.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); save(); } }));
    m.foot.append(h('button', { class: 'btn primary', onclick: save }, 'إضافة'), h('button', { class: 'btn', onclick: () => m.close() }, 'رجوع'));
    setTimeout(() => nm.focus(), 0);
  });
}

// opts: { lk, company, entries, single, excludeEntry, onChange }
export function createEditor(opts) {
  const { lk, company, single = false, excludeEntry = null } = opts;
  let entries = opts.entries;
  let errorAt = null;
  const el = h('div');
  const noticeBox = h('div');
  const ctrls = new Map();        // السطر ← عناصر التحكم (لتحديثها بدون إعادة رسم)
  const checkTimers = new Map();  // قيد ← مؤقت فحص الفواتير
  const checkSeq = new WeakMap(); // قيد ← رقم آخر فحص (لتجاهل الردود القديمة)
  const srvIssues = new WeakMap(); // قيد ← نتائج check_invoices [{ line, level, message }]
  let refHits = new Map();         // مفتاح الفاتورة ← قيود محفوظة بنفس الرقم (check_invoice_refs)
  let refTimer = null;
  const issueBar = h('div');
  const rate = lk.vatRate || 0.15;
  let table = null;
  const changed = () => { refreshCols(); opts.onChange?.(entries); };

  // الأعمدة المخفية تظهر تلقائيًا إذا احتوت بيانات أو كانت مطلوبة
  function refreshCols() {
    if (!table) return;
    const hidden = hiddenCols();
    const forced = new Set();
    for (const e of entries) for (const l of e.lines) {
      const a = accRow(l.account_id);
      if (l.party_id || l.employee_id || a?.party_rule === 'required' || taxLine(l)) forced.add('party');
      if ((l.invoice_no || '').trim() || l.invoice_date || taxLine(l)) { forced.add('inv'); forced.add('invdate'); }
      if (isVat(l) || l.tax_category) forced.add('tax');
      if (l.project_id || a?.project_rule === 'required') forced.add('project');
      if (l.cost_center_id || a?.cost_center_rule === 'required') forced.add('cc');
      if (l.equipment_id || a?.equipment_rule === 'required') forced.add('eq');
      if (l.item_id) forced.add('item');
      if ((l.description || '').trim()) forced.add('note');
      if (l.due_date) forced.add('due');
    }
    OPT_COLS.forEach(([k]) => table.classList.toggle('hide-' + k, hidden.includes(k) && !forced.has(k)));
  }

  const accRow = (id) => (id ? lk.byId('accounts', id)?.row : null);
  const isVat = (l) => (accRow(l.account_id)?.vat_role || 'none') !== 'none';
  const canCategory = (l) => { const a = accRow(l.account_id); return !!a && a.vat_role === 'none' && ['revenue', 'expense', 'asset'].includes(a.account_type); };
  const taxLine = (l) => isVat(l) || (canCategory(l) && ['zero', 'exempt'].includes(l.tax_category));

  // النقل التلقائي داخل القيد (القيمة المنقولة تتحدّث إذا تغيّر مصدرها، وإذا كتبها المستخدم بنفسه لا تُمَس).
  //   لا يمس: الأسطر المحفوظة عند تعديل قيد (اليوميات المجمّعة)، ولا خانة مسحها المستخدم بنفسه — تبقى فارغة (ملاحظة 25):
  //   رقم الفاتورة: إذا كان في القيد رقم واحد يُنقل إلى كل الأسطر الفارغة (مرجع للتتبع)
  //   الطرف: إذا كان في القيد طرف واحد يُنقل إلى سطر الضريبة وإلى كل سطر لا يخص حسابه الأطراف (مرجع فقط، لا يدخل في أرصدة الأطراف)
  //   تاريخ الفاتورة: لأي سطر فيه رقم فاتورة = تاريخ الفاتورة الوحيد في القيد، وإلا فتاريخ القيد
  function autofill(e) {
    // سطر اختير له «الفاتورة الأصلية» لا يكون مصدرًا لرقم الفاتورة ولا لتاريخها (رقم الإشعار وتاريخه هما المرجع لباقي القيد)
    const src = (k) => [...new Set(e.lines.filter((l) => !l._auto?.[k] && !(l._orig && k !== 'party_id')).map((l) => (typeof l[k] === 'string' ? l[k].trim() : l[k])).filter(Boolean))];
    const parties = src('party_id'), invs = src('invoice_no'), dates = src('invoice_date');
    e.lines.forEach((l) => {
      const c = ctrls.get(l); if (!c) return;
      const a = l._auto || (l._auto = {});
      const put = (k, v) => {
        v = v || (k === 'party_id' ? null : '');
        if ((l[k] || null) === (v || null)) { if (!v) a[k] = false; return; }
        l[k] = v; a[k] = !!v;
        if (k === 'party_id') c.partyP.set(v); else if (k === 'invoice_no') c.invNo.value = v; else c.invDate.value = v;
      };
      const row = accRow(l.account_id);
      const refOnly = !!row && (!row.party_kind || taxLine(l));
      const free = (k) => a[k] !== 'off' && (!l._saved || a[k] === true);
      if (free('party_id') && (!l.party_id || a.party_id)) { if (refOnly && !l.employee_id) put('party_id', parties.length === 1 ? parties[0] : null); else if (a.party_id) put('party_id', null); }
      if (free('invoice_no') && (!l.invoice_no || a.invoice_no)) put('invoice_no', l.account_id && invs.length === 1 ? invs[0] : '');
      if (free('invoice_date') && (!l.invoice_date || a.invoice_date)) put('invoice_date', (l.invoice_no || '').trim() ? (dates.length === 1 ? dates[0] : e.entry_date) : '');
      c.refreshTax();
    });
  }
  // المستخدم كتب الخانة بنفسه: لا تُمَس بعد كده، ولو مسحها تبقى فارغة ('off')
  const manual = (l, k) => { const a = l._auto || (l._auto = {}); const v = l[k]; a[k] = (typeof v === 'string' ? v.trim() : v) ? false : 'off'; };

  // ===== تنبيه تكرار أرقام الفواتير أثناء الإدخال (تنبيه فقط — لا يمنع الحفظ) =====
  // سطر الفاتورة = مصروف/إيراد/ضريبة/أصل ثابت، أو حساب عملاء/موردين عليه طرف — في جهته الطبيعية (لا مرتجع ولا سداد)
  const invLine = (l) => {
    const a = accRow(l.account_id);
    if (!a || !invKey(l.invoice_no)) return false;
    const kind = ['expense', 'revenue'].includes(a.account_type) || (a.vat_role || 'none') !== 'none'
      || (a.account_type === 'asset' && a.cashflow_class === 'investing')
      || (!!a.party_kind && ['asset', 'liability'].includes(a.account_type) && !!l.party_id);
    if (!kind) return false;
    return ['asset', 'expense'].includes(a.account_type) ? num(l.debit) > 0 : num(l.credit) > 0;
  };
  const entryParties = (e) => new Set(e.lines.map((l) => l.party_id).filter(Boolean));
  const entryLabel = (e) => (single ? 'القيد' : 'القيد ' + (entries.indexOf(e) + 1));
  const RANK = { info: 0, warn: 1, error: 2 };

  // 1) فحص الطرف (check_invoices كما هو): نفس الفاتورة لنفس الطرف، أو سداد أكبر من المتبقي
  function scheduleCheck(e) {
    clearTimeout(checkTimers.get(e));
    paintIssues();
    scheduleRefs();
    checkTimers.set(e, setTimeout(async () => {
      const seq = (checkSeq.get(e) || 0) + 1; checkSeq.set(e, seq);
      const snap = [...e.lines];
      const relevant = snap.some((l) => l.party_id && (l.invoice_no || '').trim());
      if (!relevant) { srvIssues.delete(e); paintIssues(); return; }
      try {
        const res = await rpc('check_invoices', { p_company: company, p_entry_date: e.entry_date || today(), p_exclude: excludeEntry,
          p_lines: snap.map((l) => ({ account_id: l.account_id, party_id: l.party_id, debit: num(l.debit), credit: num(l.credit),
            invoice_no: (l.invoice_no || '').trim() || null, invoice_date: l.invoice_date || null })) }, 'accounting');
        if (checkSeq.get(e) !== seq) return;
        srvIssues.set(e, (res || []).map((r) => ({ line: snap[r.line_index - 1], level: r.level, message: r.message })).filter((r) => r.line));
        paintIssues();
      } catch { /* التنبيه اختياري — الحفظ يفحص في كل الأحوال */ }
    }, 450));
  }

  // 2) رقم الفاتورة مسجّل من قبل في أي قيد فاتورة (حتى دون طرف: مشتريات البطاقة والصندوق) — طلب واحد للصفحة كلها
  function scheduleRefs() {
    clearTimeout(refTimer);
    refTimer = setTimeout(runRefs, 500);
  }
  async function runRefs() {
    const want = new Map();
    for (const e of entries) for (const l of e.lines) {
      if (!invLine(l)) continue;
      const k = invKey(l.invoice_no);
      if (!refHits.has(k) && !want.has(k)) want.set(k, l.invoice_no.trim());
    }
    if (!want.size) return;
    const keys = [...want.keys()].slice(0, 200); const cache = refHits;
    try {
      const res = await rpc('check_invoice_refs', { p_company: company, p_nos: keys.map((k) => want.get(k)), p_exclude: excludeEntry }, 'accounting');
      if (cache !== refHits) return;   // مُسحت الصفحة أو أُعيد تحميلها
      keys.forEach((k) => cache.set(k, []));
      for (const r of res || []) { const k = invKey(r.invoice_no); if (k) cache.get(k)?.push(r); }
      paintIssues();
    } catch { /* الدالة غير موجودة (لم يُطبَّق التحديث 041) أو مشكلة اتصال — التنبيه اختياري */ }
  }

  // 3) الرقم نفسه في قيدين داخل الصفحة نفسها (قبل الحفظ)
  function pageDupes() {
    const byKey = new Map();
    for (const e of entries) {
      const parties = entryParties(e); const done = new Set();
      for (const l of e.lines) {
        if (!invLine(l)) continue;
        const k = invKey(l.invoice_no);
        if (done.has(k)) continue; done.add(k);
        if (!byKey.has(k)) byKey.set(k, []);
        byKey.get(k).push({ e, line: l, parties });
      }
    }
    const out = [];
    for (const list of byKey.values()) {
      if (list.length < 2) continue;
      for (const a of list) {
        let level = null; const with_ = [];
        for (const b of list) {
          if (a === b) continue;
          const both = a.parties.size && b.parties.size;
          const same = both && [...a.parties].some((x) => b.parties.has(x));
          if (both && !same) continue;   // موردان مختلفان بالرقم نفسه — أمر طبيعي
          level = same || level === 'error' ? 'error' : 'warn';
          with_.push(entries.indexOf(b.e) + 1);
        }
        if (level) out.push({ e: a.e, line: a.line, level, message: `رقم الفاتورة ${a.line.invoice_no.trim()} مكرر في الصفحة نفسها مع القيد ${with_.join('، ')}` });
      }
    }
    return out;
  }

  function collectIssues() {
    const all = [];
    for (const e of entries) {
      const srv = (srvIssues.get(e) || []).filter((r) => e.lines.includes(r.line));
      srv.forEach((r) => all.push({ ...r, e }));
      const flagged = new Set(srv.filter((r) => r.level !== 'info').map((r) => invKey(r.line.invoice_no)));
      const parties = entryParties(e); const done = new Set();
      for (const l of e.lines) {
        if (!invLine(l)) continue;
        const k = invKey(l.invoice_no);
        if (done.has(k) || flagged.has(k)) continue; done.add(k);
        const hits = (refHits.get(k) || []).filter((x) => !(parties.size && x.party_ids?.length && !x.party_ids.some((p) => parties.has(p))));
        if (!hits.length) continue;
        all.push({ e, line: l, level: 'warn', message: `رقم الفاتورة ${l.invoice_no.trim()} مسجّل من قبل: ` + hits.map((x) =>
          `القيد ${x.entry_ref} بتاريخ ${fmt.date(x.entry_date)} بمبلغ ${fmt.num(x.amount)}${x.party_name ? ' — ' + x.party_name : ''}`).join(' • ') });
      }
    }
    all.push(...pageDupes());
    // ضريبة مدخلات على مورد بدون رقم ضريبي: تُرفض عند الحفظ، فنُنبّه من أول ما يُختار المورد (ملاحظة 30)
    for (const e of entries) for (const l of e.lines) {
      if (accRow(l.account_id)?.vat_role !== 'input' || !l.party_id) continue;
      const p = lk.byId('parties', l.party_id)?.row;
      if (p && !p.tax_number) all.push({ e, line: l, level: 'error',
        message: `المورد «${p.name}» بدون رقم ضريبي: لا تُسجَّل عليه ضريبة مدخلات — سجّل المبلغ كاملًا كتكلفة، أو أضف رقمه الضريبي في بطاقة الطرف` });
    }
    return all;
  }

  function paintIssues() {
    const all = collectIssues();
    const per = new Map();
    for (const r of all) { if (!per.has(r.line)) per.set(r.line, []); per.get(r.line).push(r); }
    for (const e of entries) for (const l of e.lines) ctrls.get(l)?.setInvStatus(per.get(l) || null);
    const seen = new Set();
    const bad = all.filter((r) => r.level !== 'info').filter((r) => { const k = entries.indexOf(r.e) + '|' + r.message; if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => RANK[b.level] - RANK[a.level] || entries.indexOf(a.e) - entries.indexOf(b.e));
    if (!bad.length) { issueBar.replaceChildren(); return; }
    const errors = bad.some((r) => r.level === 'error');
    const MAX = 12;
    issueBar.replaceChildren(h('div', { class: 'notice inv-issues ' + (errors ? 'bad' : 'warn') },
      h('div', { class: 'inv-issues-head' }, h('b', {}, `تنبيهات قبل الحفظ (${bad.length})`),
        h('span', {}, errors ? ' — الأحمر سيُرفض عند الحفظ (الفاتورة نفسها للطرف نفسه). اضغط على التنبيه للانتقال إلى السطر.' : ' — التنبيه لا يمنع الحفظ؛ راجِع قبل الحفظ. اضغط على التنبيه للانتقال إلى السطر.')),
      h('ul', {}, bad.slice(0, MAX).map((r) => {
        const ei = entries.indexOf(r.e); const li = r.e.lines.indexOf(r.line);
        return h('li', { class: r.level }, h('a', { href: '#', onclick: (ev) => { ev.preventDefault(); focusCell({ e: ei, l: li, f: 'inv' }); } },
          `${entryLabel(r.e)}، السطر ${li + 1}:`), ' ', r.message);
      }), bad.length > MAX ? h('li', {}, `و${bad.length - MAX} تنبيهات أخرى`) : null)));
  }

  function draw(notice, focus) {
    ctrls.clear();
    const tbody = h('tbody');
    entries.forEach((e, ei) => {
      const { d, c, diff } = entryDiff(e);
      const n = e.lines.length;
      e.lines.forEach((l, li) => {
        const tr = h('tr', { 'data-e': ei, 'data-l': li, class: 'je-row' + (ei % 2 ? ' alt' : '') + (li === 0 ? ' first' : '') + (errorAt && errorAt.e === ei && (errorAt.l === null || errorAt.l === li) ? ' err' : '') });
        if (li === 0) {
          const typeSel = h('select', { class: 'input cell-input', 'data-f': 'type', title: 'نوع القيد' },
            ['regular', 'opening', 'adjustment', 'vat_settlement'].map((t) => h('option', { value: t, selected: e.entry_type === t }, ENTRY_TYPES[t])));
          typeSel.addEventListener('change', () => { e.entry_type = typeSel.value; changed(); });
          const dateIn = h('input', { class: 'input cell-input', type: 'date', value: e.entry_date || '', 'data-f': 'date', title: 'تاريخ القيد' });
          dateIn.addEventListener('change', () => { e.entry_date = dateIn.value; autofill(e); changed(); scheduleCheck(e); });
          const descIn = h('textarea', { class: 'input cell-input je-desc', rows: 1, placeholder: 'بيان القيد', 'data-f': 'desc' }, e.description || '');
          descIn.addEventListener('input', () => { e.description = descIn.value; changed(); });
          tr.append(h('td', { rowspan: n, class: 'je-no c-no' },
            h('div', { class: 'je-head' }, h('span', { class: 'je-num' }, single ? '' : ei + 1),
              h('span', { class: 'badge ' + (diff === 0 && d > 0 ? 'ok' : d === 0 && c === 0 ? '' : 'bad'), 'data-diff': ei },
                diff === 0 && d > 0 ? 'متوازن' : d === 0 && c === 0 ? 'فارغ' : 'فرق ' + fmt.num(Math.abs(diff)))),
            dateIn, typeSel),
          h('td', { rowspan: n, class: 'je-desc-cell c-desc' }, descIn));
        }
        tr.append(...lineCells(e, ei, l, li));
        tbody.append(tr);
      });
    });

    const totals = entries.reduce((s, e) => { const x = entryDiff(e); s.d += x.d; s.c += x.c; return s; }, { d: 0, c: 0 });
    table = h('table', { class: 'grid je-grid' },
      h('thead', {}, h('tr', {}, COLS.map(([k, t]) => h('th', { class: 'c-' + k }, t)))),
      tbody,
      h('tfoot', {}, h('tr', {}, h('td', { colspan: 3, style: { fontWeight: 700 } }, single ? 'الإجمالي' : `${entries.length} قيد`),
        h('td', { class: 'num', style: { fontWeight: 700 } }, fmt.num(totals.d)), h('td', { class: 'num', style: { fontWeight: 700 } }, fmt.num(totals.c)),
        h('td', { colspan: COLS.length - 5 }))));
    table.addEventListener('keydown', onKey);
    refreshCols();

    noticeBox.replaceChildren(notice ? h('div', { class: 'notice warn', style: { marginBottom: '10px' } }, notice) : '');
    el.replaceChildren(noticeBox, issueBar,
      h('div', { class: 'card' },
        h('div', { class: 'table-wrap je-wrap' }, table),
        h('div', { class: 'toolbar', style: { borderTop: '1px solid var(--line)', borderBottom: 0 } },
          h('button', { class: 'btn', onclick: () => { const e = entries[entries.length - 1]; e.lines.push(emptyLine()); redraw({ e: entries.length - 1, l: e.lines.length - 1, f: 'account' }); } }, '+ سطر'),
          single ? '' : h('button', { class: 'btn', onclick: addEntry }, '+ قيد جديد'),
          h('span', { class: 'help' }, (single ? 'Enter: الخانة التالية • في آخر السطر: سطر جديد' : 'Enter: الخانة التالية • في آخر السطر: سطر جديد • Ctrl+Enter: قيد جديد') + ' • الأسهم: التنقل بين الخانات • Alt+↓: فتح القائمة'),
          h('div', { class: 'grow' }),
          h('button', { class: 'btn', title: 'اختيار الأعمدة الظاهرة', onclick: () => chooseColumns(refreshCols) }, icon('columns'), 'الأعمدة'),
          ...(opts.footExtras ? opts.footExtras() : []))));
    paintIssues();
    entries.forEach((e) => { if (e.lines.some((l) => (l.invoice_no || '').trim())) scheduleCheck(e); });
    if (focus) focusCell(focus);
  }

  function redraw(focus) { changed(); draw(null, focus); }

  function addEntry() {
    const last = entries[entries.length - 1];
    entries.push(emptyEntry(last?.entry_date));
    redraw({ e: entries.length - 1, l: 0, f: 'desc' });
  }

  function focusCell({ e, l, f }) {
    const sel = ['date', 'desc', 'type'].includes(f) ? `tr[data-e="${e}"][data-l="0"] [data-f="${f}"]` : `tr[data-e="${e}"][data-l="${l}"] [data-f="${f}"]`;
    setTimeout(() => el.querySelector(sel)?.focus(), 0);
  }

  function updateBadge(ei) {
    const b = el.querySelector(`[data-diff="${ei}"]`); if (!b) return;
    const { d, c, diff } = entryDiff(entries[ei]);
    b.className = 'badge ' + (diff === 0 && d > 0 ? 'ok' : d === 0 && c === 0 ? '' : 'bad');
    b.textContent = diff === 0 && d > 0 ? 'متوازن' : d === 0 && c === 0 ? 'فارغ' : 'فرق ' + fmt.num(Math.abs(diff));
    const totals = entries.reduce((s, x) => { const t = entryDiff(x); s.d += t.d; s.c += t.c; return s; }, { d: 0, c: 0 });
    const tf = el.querySelectorAll('tfoot td.num');
    if (tf[0]) tf[0].textContent = fmt.num(totals.d);
    if (tf[1]) tf[1].textContent = fmt.num(totals.c);
  }

  function lineCells(e, ei, l, li) {
    // خانة الحساب تقبل الحساب أو اسم المورد/العميل (فتختار حسابه وتسجّل الطرف)
    const accValue = () => (l.party_id && lk.isPartyAccount(l.account_id) ? lk.ensureCombo(l.party_id, l.account_id) : l.account_id);
    const accP = picker({ options: lk.accountOptions, listKey: 'accx-' + company, value: accValue(), placeholder: 'الحساب أو المورد/العميل', cls: 'acc', gridNav: true, meta: lk.balText, onOpen: lk.loadBalances,
      onSpecial: async (_, typed) => {
        const o = await quickAddParty(lk, { name: '' });
        if (!o) return;
        const c = lk.accountOptions.find((x) => x.combo && x.party === o.id);
        if (!c) { toast('أُضيف الطرف، لكن لا يوجد في الشجرة حساب موردين/عملاء يقبله — اختر الحساب واكتب الطرف في خانته', 'warn'); return; }
        accP.set(c.id); onAcc();
      } });
    accP.el.dataset.f = 'account';
    const dr = h('input', { class: 'input cell-input num', inputmode: 'decimal', value: l.debit, 'data-f': 'debit' });
    const cr = h('input', { class: 'input cell-input num', inputmode: 'decimal', value: l.credit, 'data-f': 'credit' });
    const partyP = picker({ options: lk.partyLists.party, listKey: 'party+', value: l.party_id || l.employee_id, placeholder: 'الطرف', gridNav: true, meta: lk.balText, onOpen: lk.loadBalances,
      onSpecial: async () => {
        const kind = accRow(l.account_id)?.party_kind === 'customer' || accRow(l.account_id)?.vat_role === 'output' ? 'customer' : 'supplier';
        const o = await quickAddParty(lk, { kind });
        if (o) { partyP.set(o.id); onParty(); }
      } });
    partyP.el.dataset.f = 'party';
    const invNo = h('input', { class: 'input cell-input inv', value: l.invoice_no || '', placeholder: 'رقم الفاتورة', 'data-f': 'inv', dir: 'ltr' });
    const invSt = h('span', { class: 'inv-st' });
    // الفاتورة الأصلية (ملاحظة 11): على سطر حساب العميل/المورد في جهة الخصم (مرتجع أو سداد) يُختار رقم الفاتورة التي يُخصم منها السطر
    //   من فواتير الطرف المفتوحة. رقم الإشعار يبقى على سطر الضريبة للإقرار — نفس طريقة إشعارات المبيعات الدائنة في النظام
    const origBtn = h('button', { class: 'btn ghost sm inv-orig', type: 'button', tabindex: -1, style: { display: 'none' },
      title: 'الفاتورة الأصلية: اختر الفاتورة التي يُخصم منها هذا المرتجع أو السداد (رقم الإشعار يبقى على سطر الضريبة للإقرار)',
      onclick: () => pickOriginal() }, 'الأصلية');
    const settleLine = () => {
      const a = accRow(l.account_id);
      if (!a || !l.party_id || !a.party_kind || a.party_kind === 'employee' || (a.vat_role || 'none') !== 'none' || !['asset', 'liability'].includes(a.account_type)) return false;
      return a.account_type === 'liability' ? num(l.debit) > 0 : num(l.credit) > 0;
    };
    async function pickOriginal() {
      const m = modal({ title: 'الفاتورة الأصلية', size: 'wide' });
      const pname = lk.byId('parties', l.party_id)?.row?.name || '';
      m.body.append(h('p', { class: 'muted', style: { marginTop: 0 } },
        `فواتير «${pname}» المفتوحة على هذا الحساب. اختر الفاتورة التي يُخصم منها السطر؛ رقم الإشعار يبقى على سطر الضريبة.`));
      const box = h('div', {}, h('p', { class: 'muted' }, 'جارٍ التحميل…')); m.body.append(box);
      m.foot.append(h('button', { class: 'btn', onclick: () => m.close() }, 'إغلاق'));
      let rows;
      try { rows = await rpc('open_invoices', { p_company: company, p_as_of: e.entry_date || today(), p_party: l.party_id }, 'accounting'); }
      catch (err) { box.replaceChildren(h('p', { class: 'notice bad' }, err.message)); return; }
      rows = (rows || []).filter((r) => r.account_id === l.account_id && r.invoice_no && Number(r.remaining) > 0.005);
      if (!rows.length) { box.replaceChildren(h('p', { class: 'muted' }, 'لا توجد فواتير مفتوحة لهذا الطرف على هذا الحساب حتى تاريخ القيد.')); return; }
      const amt = num(l.debit) || num(l.credit);
      box.replaceChildren(h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', {}, h('tr', {}, ['رقم الفاتورة', 'التاريخ', 'القيد', 'القيمة', 'المتبقي', ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, rows.map((r) => h('tr', {},
          h('td', { dir: 'ltr' }, r.invoice_no), h('td', {}, fmt.date(r.invoice_date)), h('td', {}, r.entry_ref),
          h('td', { class: 'num' }, fmt.num(r.amount)),
          h('td', { class: 'num' + (amt > Number(r.remaining) + 0.005 ? ' neg' : '') , title: amt > Number(r.remaining) + 0.005 ? 'مبلغ السطر أكبر من المتبقي من الفاتورة' : '' }, fmt.num(r.remaining)),
          h('td', {}, h('button', { class: 'btn sm primary', onclick: () => {
            l.invoice_no = r.invoice_no; invNo.value = r.invoice_no; manual(l, 'invoice_no'); l._orig = true;
            l.invoice_date = r.invoice_date || ''; invDate.value = l.invoice_date; manual(l, 'invoice_date');
            m.close(); autofill(e); changed(); scheduleCheck(e); table.classList.remove('hide-inv', 'hide-invdate');
          } }, 'اختيار'))))))));
    }
    const invDate = h('input', { class: 'input cell-input', type: 'date', value: l.invoice_date || '', 'data-f': 'invdate' });
    const dueDate = h('input', { class: 'input cell-input', type: 'date', value: l.due_date || '', 'data-f': 'due', title: 'تاريخ استحقاق الفاتورة إذا اختلف عن مدة سداد الطرف' });
    dueDate.addEventListener('change', () => { l.due_date = dueDate.value; changed(); });
    const base = h('input', { class: 'input cell-input num', inputmode: 'decimal', value: l.tax_base || '', placeholder: 'المبلغ الخاضع', 'data-f': 'base', title: 'المبلغ الخاضع للضريبة (قبل الضريبة)' });
    const cat = h('select', { class: 'input cell-input', 'data-f': 'cat', title: 'الفئة الضريبية للإقرار' },
      h('option', { value: '' }, '—'), Object.entries(TAX_CATEGORIES).filter(([k]) => k !== 'standard').map(([k, v]) => h('option', { value: k, selected: l.tax_category === k }, v)));
    const projP = picker({ options: lk.projects, listKey: 'proj-' + company, value: l.project_id, placeholder: 'المشروع', gridNav: true }); projP.el.dataset.f = 'project';
    const ccP = picker({ options: lk.costCenters, listKey: 'cc-' + company, value: l.cost_center_id, placeholder: 'المركز', gridNav: true }); ccP.el.dataset.f = 'cc';
    const eqP = picker({ options: lk.equipment, listKey: 'eq-' + company, value: l.equipment_id, placeholder: 'المعدة', gridNav: true }); eqP.el.dataset.f = 'equipment';
    const itemP = picker({ options: lk.items || [], listKey: 'item', value: l.item_id, placeholder: 'البند', gridNav: true }); itemP.el.dataset.f = 'item';
    itemP.el.title = 'نوع المصروف من التصنيفات (غيار زيت، كفرات، غسيل…) — للتحليل في المشاريع والمعدات';
    const note = h('input', { class: 'input cell-input', value: l.description || '', 'data-f': 'note' });

    // خانة الضريبة: مبلغ خاضع لسطر حساب الضريبة، أو فئة (صفري/معفى) لسطر إيراد أو مصروف
    const refreshTax = () => {
      const vat = isVat(l);
      base.style.display = vat ? '' : 'none';
      cat.style.display = vat ? 'none' : '';
      cat.disabled = !canCategory(l);
      if (cat.disabled && l.tax_category) { l.tax_category = ''; cat.value = ''; }
      const amt = num(l.debit) || num(l.credit);
      base.placeholder = vat && amt ? fmt.num(round2(amt / rate)) : 'المبلغ الخاضع';
      const b = num(l.tax_base);
      const off = vat && b && amt && Math.abs(round2(b * rate) - amt) > 0.1;
      base.classList.toggle('warnbox', !!off);
      base.title = off ? `الضريبة ${fmt.num(amt)} لا تساوي ${rate * 100}% من المبلغ الخاضع (${fmt.num(round2(b * rate))}) — راجع الفاتورة` : 'المبلغ الخاضع للضريبة (قبل الضريبة)';
      const t = taxLine(l);
      origBtn.style.display = settleLine() ? '' : 'none';
      [invNo, invDate].forEach((x) => x.classList.toggle('req', t));
      partyP.el.classList.toggle('req', t || accRow(l.account_id)?.party_rule === 'required');
    };
    // list: كل التنبيهات على السطر — يظهر الأشد (✗ خطأ، ! تنبيه، ✓ سليم) والرسائل كلها في التلميح
    const setInvStatus = (list) => {
      const r = list?.length ? list.reduce((a, b) => (RANK[b.level] > RANK[a.level] ? b : a)) : null;
      const msg = list?.length ? list.map((x) => x.message).join('\n') : '';
      invSt.className = 'inv-st' + (r ? ' ' + r.level : '');
      invSt.textContent = !r ? '' : r.level === 'error' ? '✗' : r.level === 'warn' ? '!' : '✓';
      invSt.title = msg;
      invNo.classList.toggle('invalid', r?.level === 'error');
      invNo.classList.toggle('warnbox', r?.level === 'warn');
      invNo.title = msg;
    };
    ctrls.set(l, { partyP, invNo, invDate, refreshTax, setInvStatus });

    // الطرف متاح في كل سطر (مرجع للتتبع). تُصفّى القائمة حسب نوع الحساب، ويُميَّز الإجباري
    const applyRules = (a) => {
      const r = a?.row;
      const setRule = (p, rule) => p.el.classList.toggle('req', rule === 'required');
      if (!r) { [partyP, projP, ccP, eqP].forEach((p) => p.el.classList.remove('req')); refreshTax(); return; }
      const kind = r.party_kind || (r.vat_role === 'input' ? 'supplier' : r.vat_role === 'output' ? 'customer' : null);
      const list = kind === 'employee' ? [lk.employees, 'emp-' + company] : kind === 'customer' ? [lk.partyLists.cust, 'cust+'] : kind === 'supplier' ? [lk.partyLists.supp, 'supp+'] : [lk.partyLists.party, 'party+'];
      partyP.setOptions(list[0], list[1]);
      setRule(partyP, r.party_rule);
      setRule(projP, r.project_rule); setRule(ccP, r.cost_center_rule); setRule(eqP, r.equipment_rule);
      partyP.el.placeholder = ({ employee: 'الموظف', customer: 'العميل', supplier: 'المورد' }[kind] || 'الطرف');
      syncParty();
      refreshTax();
    };
    const syncParty = () => {
      const kind = accRow(l.account_id)?.party_kind;
      if (kind === 'employee') { l.employee_id = partyP.id; l.party_id = null; } else { l.party_id = partyP.id; l.employee_id = null; }
    };

    const initialAcc = l.account_id ? lk.byId('accounts', l.account_id) : null;
    if (initialAcc) { applyRules(initialAcc); partyP.set(l.party_id || l.employee_id); } else refreshTax();

    const after = (fn) => () => setTimeout(() => { fn(); changed(); }, 0);
    // اختيار الحساب: إذا اختير طرف (مورد ← حسابه) يُسجَّل الحساب والطرف معًا ويُحفظ كحساب افتراضي للطرف
    const rememberDefault = () => {
      const r = accRow(l.account_id); const p = l.party_id && lk.byId('parties', l.party_id);
      if (!r || !p || !lk.isPartyAccount(l.account_id)) return;
      const role = ['customer', 'supplier'].includes(r.party_kind) ? r.party_kind : p.row.is_supplier ? 'supplier' : 'customer';
      rememberPartyAccount(company, l.party_id, role, l.account_id);
    };
    function onAcc() {
      const { account, party } = parseAcc(accP.id);
      const wasParty = lk.isPartyAccount(l.account_id);
      l.account_id = account;
      applyRules(lk.byId('accounts', account));
      if (party) { partyP.set(party); syncParty(); manual(l, 'party_id'); rememberDefault(); }
      else if (lk.isPartyAccount(account) && l.party_id) { accP.set(lk.ensureCombo(l.party_id, account)); rememberDefault(); }
      else if (wasParty && !lk.isPartyAccount(account) && l.party_id && !l._auto?.party_id) { partyP.set(null); syncParty(); }
      autofill(e); scheduleCheck(e);
    }
    function onParty() {
      syncParty(); manual(l, 'party_id');
      if (lk.isPartyAccount(l.account_id)) { accP.set(l.party_id ? lk.ensureCombo(l.party_id, l.account_id) : l.account_id); rememberDefault(); }
      autofill(e); scheduleCheck(e); changed();
    }
    accP.el.addEventListener('change', after(onAcc));
    dr.addEventListener('input', () => { l.debit = dr.value; if (dr.value.trim()) { cr.value = ''; l.credit = ''; } updateBadge(ei); refreshTax(); changed(); scheduleCheck(e); });
    cr.addEventListener('input', () => { l.credit = cr.value; if (cr.value.trim()) { dr.value = ''; l.debit = ''; } updateBadge(ei); refreshTax(); changed(); scheduleCheck(e); });
    partyP.el.addEventListener('change', () => setTimeout(onParty, 0));
    invNo.addEventListener('input', () => { l.invoice_no = invNo.value; manual(l, 'invoice_no'); l._orig = false; changed(); });
    invNo.addEventListener('change', () => { autofill(e); changed(); scheduleCheck(e); });
    invDate.addEventListener('change', () => { l.invoice_date = invDate.value; manual(l, 'invoice_date'); autofill(e); changed(); scheduleCheck(e); });
    base.addEventListener('input', () => { l.tax_base = base.value; refreshTax(); changed(); });
    cat.addEventListener('change', () => { l.tax_category = cat.value; applyRules(lk.byId('accounts', l.account_id)); autofill(e); changed(); });
    projP.el.addEventListener('change', after(() => { l.project_id = projP.id; }));
    ccP.el.addEventListener('change', after(() => { l.cost_center_id = ccP.id; }));
    eqP.el.addEventListener('change', after(() => { l.equipment_id = eqP.id; }));
    itemP.el.addEventListener('change', after(() => { l.item_id = itemP.id; }));
    note.addEventListener('input', () => { l.description = note.value; changed(); });

    // اقتراح المبلغ المتبقي للتوازن، والمبلغ الخاضع، عند الدخول إلى خانة فارغة
    const suggest = (input, side) => input.addEventListener('focus', () => {
      if (input.value || (side === 'debit' ? cr.value : dr.value)) return;
      const { diff } = entryDiff(e);
      if (side === 'credit' && diff > 0) input.placeholder = fmt.num(diff);
      else if (side === 'debit' && diff < 0) input.placeholder = fmt.num(-diff);
      else input.placeholder = '';
    });
    suggest(dr, 'debit'); suggest(cr, 'credit');
    [dr, cr, base].forEach((inp) => inp.addEventListener('keydown', (ev) => {
      if ((ev.key === 'Enter' || ev.key === 'Tab') && !inp.value && /[0-9]/.test(inp.placeholder)) {
        inp.value = inp.placeholder.replace(/,/g, ''); inp.dispatchEvent(new Event('input'));
      }
    }));

    const delBtn = h('button', { class: 'btn ghost sm', title: 'حذف السطر', tabindex: -1, onclick: () => {
      e.lines.splice(li, 1);
      if (e.lines.length === 0) { if (single) e.lines.push(emptyLine()); else entries.splice(ei, 1); }
      if (entries.length === 0) entries.push(emptyEntry());
      redraw();
    } }, '×');

    return [h('td', { class: 'acc-cell c-acc' }, accP.el), h('td', { class: 'c-dr' }, dr), h('td', { class: 'c-cr' }, cr), h('td', { class: 'c-party' }, partyP.el),
      h('td', { class: 'inv-cell c-inv' }, invNo, invSt, origBtn), h('td', { class: 'c-invdate' }, invDate), h('td', { class: 'c-due' }, dueDate), h('td', { class: 'c-tax' }, base, cat),
      h('td', { class: 'c-project' }, projP.el), h('td', { class: 'c-cc' }, ccP.el), h('td', { class: 'c-eq' }, eqP.el), h('td', { class: 'c-item' }, itemP.el), h('td', { class: 'c-note' }, note), h('td', { class: 'c-del' }, delBtn)];
  }

  function onKey(ev) {
    const t = ev.target;
    if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement)) return;
    const tr = t.closest('tr'); if (!tr || tr.dataset.e === undefined) return;
    const ei = Number(tr.dataset.e), li = Number(tr.dataset.l);
    if (ev.key.startsWith('Arrow') && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey) { arrowKey(ev, t); return; }
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); if (!single) { t.blur(); addEntry(); } return; }
    if (ev.key !== 'Enter' || ev.shiftKey) return;
    ev.preventDefault();
    setTimeout(() => {
      const inputs = [...tr.querySelectorAll('input:not([disabled]), select:not([disabled]), textarea')].filter((x) => x.offsetParent !== null);
      const i = inputs.indexOf(t);
      if (i >= 0 && i < inputs.length - 1) { inputs[i + 1].focus(); inputs[i + 1].select?.(); return; }
      const e = entries[ei];
      if (li < e.lines.length - 1) focusCell({ e: ei, l: li + 1, f: 'account' });
      else { e.lines.push(emptyLine()); redraw({ e: ei, l: li + 1, f: 'account' }); }
    }, 0);
  }

  // ===== التنقل بالأسهم مثل Excel =====
  //   أعلى/أسفل: العمود نفسه في السطر السابق/التالي (والتاريخ/النوع/البيان: الخانة نفسها في القيد السابق/التالي)
  //   يمين/يسار (الصفحة من اليمين إلى اليسار): الخانة المجاورة. إذا كان في الخانة نص غير محدد كله يحرك السهم المؤشر
  //   داخل النص أولًا، وعند وصوله إلى الطرف ينتقل. الأسهم لا تُنشئ سطورًا جديدة.
  const FOCUSABLE = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled])';
  const ctlsIn = (root) => [...root.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null);
  const colOf = (x) => [...(x.closest('td')?.classList || [])].find((c) => c.startsWith('c-'));
  function goTo(x) {
    if (!x) return false;
    x.focus();
    try { if (x.select && x.type !== 'date') x.select(); } catch { /* بعض الخانات لا تدعم التحديد */ }
    return true;
  }
  function moveV(t, dir) {
    const tr = t.closest('tr'); const col = colOf(t);
    if (col === 'c-no' || col === 'c-desc') {
      for (let ei = Number(tr.dataset.e) + dir; ei >= 0 && ei < entries.length; ei += dir) {
        const x = el.querySelector(`tr[data-e="${ei}"][data-l="0"] [data-f="${t.dataset.f}"]`);
        if (x && !x.disabled && x.offsetParent !== null) return goTo(x);
      }
      return false;
    }
    const rows = [...tr.parentElement.rows];
    for (let i = rows.indexOf(tr) + dir; i >= 0 && i < rows.length; i += dir) {
      const td = rows[i].querySelector('td.' + col);
      const x = td && ctlsIn(td)[0];
      if (x) return goTo(x);
    }
    return false;
  }
  function moveH(t, dir) {
    const tr = t.closest('tr');
    const first = tr.dataset.l === '0' ? tr : el.querySelector(`tr[data-e="${tr.dataset.e}"][data-l="0"]`);
    const head = tr === first || !first ? [] : [...first.querySelectorAll('td.c-no, td.c-desc')].flatMap(ctlsIn);
    const list = [...head, ...ctlsIn(tr)];
    const i = list.indexOf(t);
    return i >= 0 && goTo(list[i + dir]);
  }
  function arrowKey(ev, t) {
    const k = ev.key;
    const vert = k === 'ArrowUp' || k === 'ArrowDown';
    if (!vert && k !== 'ArrowLeft' && k !== 'ArrowRight') return;
    const move = () => (vert ? moveV(t, k === 'ArrowDown' ? 1 : -1) : moveH(t, k === 'ArrowLeft' ? 1 : -1));
    const area = t instanceof HTMLTextAreaElement;
    // القوائم (النوع/الفئة) والتاريخ لأعلى/لأسفل والخانات ذات السطر الواحد لأعلى/لأسفل: انتقال مباشر
    if (t instanceof HTMLSelectElement || (vert && !area)) { ev.preventDefault(); move(); return; }
    if (t.type === 'date') return;   // يمين/يسار داخل التاريخ: بين اليوم والشهر والسنة
    const v = t.value; const s0 = t.selectionStart; const s1 = t.selectionEnd;
    if (!v || (s0 === 0 && s1 === v.length)) { ev.preventDefault(); move(); return; }
    // المؤشر داخل النص: يُترك ليتحرك، وإذا لم يتحرك (عند الطرف) يتم الانتقال
    setTimeout(() => { if (document.activeElement === t && t.selectionStart === s0 && t.selectionEnd === s1) move(); }, 0);
  }

  // تجميع القيود للحفظ مع فحص سريع في الشاشة. يُرجع {payload, clean} أو يرمي خطأً يحدد مكان السطر
  function collect() {
    const clean = entries.map((e, src) => ({ ...e, src, lines: e.lines.map((l, lsrc) => ({ ...l, lsrc })).filter((l) => l.account_id || num(l.debit) || num(l.credit)) }))
      .filter((e) => e.lines.length || (e.description || '').trim());
    if (!clean.length) throw Object.assign(new Error('الصفحة فارغة'), { at: null });
    for (let i = 0; i < clean.length; i++) {
      const e = clean[i]; const label = single ? 'القيد' : `القيد ${i + 1}`;
      const fail = (msg, j = null) => { throw Object.assign(new Error(`${label}: ${msg}`), { at: { e: e.src, l: j === null ? null : e.lines[j].lsrc } }); };
      if (!e.entry_date) fail('التاريخ مطلوب');
      if (!(e.description || '').trim()) fail('البيان مطلوب');
      if (e.lines.length < 2) fail('يحتاج إلى سطرين على الأقل');
      for (let j = 0; j < e.lines.length; j++) {
        const l = e.lines[j];
        if (!l.account_id) fail(`السطر ${j + 1}: الحساب مطلوب`, j);
        if (!num(l.debit) && !num(l.credit)) fail(`السطر ${j + 1}: المبلغ مطلوب`, j);
      }
      if (entryDiff(e).diff !== 0) fail('غير متوازن (فرق ' + fmt.num(Math.abs(entryDiff(e).diff)) + ')');
    }
    const payload = clean.map((e) => ({
      entry_date: e.entry_date, description: e.description.trim(), entry_type: e.entry_type || 'regular',
      lines: e.lines.map((l) => ({
        account_id: l.account_id, debit: num(l.debit) || 0, credit: num(l.credit) || 0,
        party_id: l.party_id, employee_id: l.employee_id, project_id: l.project_id, cost_center_id: l.cost_center_id,
        equipment_id: l.equipment_id, item_id: l.item_id || null, description: (l.description || '').trim() || null,
        invoice_no: (l.invoice_no || '').trim() || null, invoice_date: l.invoice_date || null, due_date: l.due_date || null,
        tax_base: isVat(l) && num(l.tax_base) ? num(l.tax_base) : null,
        tax_category: !isVat(l) && l.tax_category ? l.tax_category : null,
      })),
    }));
    return { payload, clean };
  }

  // تحديد مكان خطأ رسالة الخادم: "القيد 3، السطر 2: …" أو "القيد، السطر 2: …"
  function showServerError(message, clean) {
    const m = String(message).match(/القيد(?: (\d+))?(?:، السطر (\d+))?/);
    errorAt = null;
    if (m) {
      const target = clean[(m[1] ? Number(m[1]) : 1) - 1];
      if (target) errorAt = { e: target.src, l: m[2] ? target.lines[Number(m[2]) - 1]?.lsrc ?? null : null };
    }
    draw(message);
  }
  function showError(message, at) { errorAt = at || null; draw(message); }

  draw(opts.notice);
  return {
    el, collect, showServerError, showError,
    get entries() { return entries; },
    // التنبيهات الحالية (خطأ/تنبيه) — تستخدمها شاشة الحفظ للتأكيد
    issues() { return collectIssues().filter((r) => r.level !== 'info'); },
    // قبل الحفظ: فحص الأرقام التي لم تُفحص بعد فورًا (دون انتظار المؤقت)
    async flushChecks() { clearTimeout(refTimer); await runRefs(); },
    load(list, notice) { entries = list; errorAt = null; refHits = new Map(); draw(notice); },
  };
}
