// مسودات الفواتير والفواتير المبدئية (ملاحظة 20): مسودة ← مُرسَلة ← محوّلة إلى فاتورة مبيعات / ملغاة
//   مستند يُرسل للعميل قبل إصدار الفاتورة الضريبية من المنارة — ليس مستندًا ضريبيًا ولا ينشئ أي قيد.
//   النوع: فاتورة عادية أو مستخلص على عقد. اللغة: عربية أو إنجليزية بالكامل. العنوان: فاتورة مبدئية أو مسودة.
//   المرسلة لا تُعدَّل: تُنشأ منها مراجعة بالرقم نفسه (R2) وتبقى السابقة محفوظة. الملغاة تبقى في الأرشيف بسببها.
import { acc, core, rpc } from '../../shared/sb.js';
import { h, fmt, modal, toast, confirmDialog, askReason } from '../../shared/ui.js';
import { state } from '../../shared/state.js';
import { brand, companyInfo, refreshCompanies, hijri } from '../../shared/branding.js';
import { loadLookups, picker, today } from './lookups.js';
import { amountInWords, amountInWordsEn } from './print.js';
import { salesEditor } from './sales.js';

const ids = () => (state.selectedCompanies.length ? state.selectedCompanies : state.companies().map((c) => c.id));
export const DSTATE = {
  draft: ['مسودة', ''], sent: ['مُرسَلة', 'warn'], converted: ['محوّلة', 'ok'], superseded: ['مُستبدَلة', ''], cancelled: ['ملغاة', 'bad'],
};
const KIND = { normal: 'فاتورة عادية', progress: 'مستخلص' };
const TITLE_KIND = { proforma: 'فاتورة مبدئية', draft: 'مسودة' };
const REF = { po: 'أمر شراء', customer: 'عقد' };
const badge = (s) => h('span', { class: 'badge ' + (DSTATE[s]?.[1] || '') }, DSTATE[s]?.[0] || s);
const num = (v) => fmt.num(v);
const qty = (v) => (Number(v) % 1 === 0 ? String(Number(v)) : fmt.num(v, 3).replace(/0+$/, ''));
export const draftRef = (d) => d.draft_no + (d.revision > 1 ? ` (R${d.revision})` : '');
const hasArabic = (s) => /[؀-ۿ]/.test(String(s || ''));
const UNITS = {
  ar: ['طن', 'كجم', 'م²', 'م', 'م³', 'قطعة', 'مقطوعية', 'يوم', 'ساعة', 'شهر', 'رحلة', 'لتر'],
  en: ['Ton', 'Kg', 'm²', 'm', 'm³', 'Pc', 'Lump Sum', 'Day', 'Hour', 'Month', 'Trip', 'Liter'],
};

// ---------------------------------------------------------------------
// القائمة (الأرشيف)
// ---------------------------------------------------------------------
export function renderDrafts(el) {
  const y = new Date().getFullYear();
  const from = h('input', { class: 'input', type: 'date', value: `${y}-01-01`, style: { width: 'auto' } });
  const to = h('input', { class: 'input', type: 'date', value: `${y}-12-31`, style: { width: 'auto' } });
  const stSel = h('select', { class: 'input', style: { width: 'auto' } }, h('option', { value: '' }, 'كل الحالات'),
    Object.entries(DSTATE).filter(([k]) => k !== 'superseded').map(([k, [t]]) => h('option', { value: k }, t)));
  const q = h('input', { class: 'input', placeholder: 'الرقم أو العميل أو الموضوع أو المشروع أو الفاتورة', style: { width: '260px' } });
  const old = h('input', { type: 'checkbox' });
  const out = h('div');
  const lvl2 = state.can('accounting', 2);
  el.replaceChildren(
    h('div', { class: 'card', style: { marginBottom: '12px' } }, h('div', { class: 'toolbar' },
      h('label', {}, 'من'), from, h('label', {}, 'إلى'), to, stSel, q, h('label', { class: 'check' }, old, 'إظهار المراجعات السابقة'), h('div', { class: 'grow' }),
      lvl2 ? h('button', { class: 'btn primary', onclick: () => draftEditor({ onDone: load }) }, '＋ مسودة جديدة') : null)),
    out);
  [from, to].forEach((x) => x.addEventListener('change', load));
  [stSel, old].forEach((x) => x.addEventListener('change', draw));
  let t; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(draw, 200); });
  let rows = [];

  async function load() {
    out.replaceChildren(h('div', { class: 'empty' }, 'جارٍ التحميل…'));
    const { data, error } = await acc.from('v_sales_drafts').select('*').in('company_id', ids()).gte('draft_date', from.value).lte('draft_date', to.value)
      .order('draft_date', { ascending: false }).order('draft_no', { ascending: false }).order('revision', { ascending: false }).limit(2000);
    if (error) {
      out.replaceChildren(h('div', { class: 'notice bad' }, /v_sales_drafts|does not exist|schema cache/i.test(error.message)
        ? 'لم يُطبَّق تحديث قاعدة البيانات 042 بعد — شغّل الملف 042_sales_drafts.sql في SQL Editor أولًا.' : error.message));
      return;
    }
    rows = data; draw();
  }
  function draw() {
    const nq = q.value.trim().toLowerCase();
    const latest = rows.filter((r) => r.is_latest);
    const list = rows.filter((r) => (old.checked || r.is_latest) && (!stSel.value || r.state === stSel.value)
      && (!nq || [r.draft_no, r.customer_name, r.subject, r.project_code, r.project_name, r.contract_no, r.converted_invoice_no]
        .some((v) => String(v || '').toLowerCase().includes(nq))));
    const cnt = (s) => latest.filter((r) => r.state === s);
    const open = [...cnt('draft'), ...cnt('sent')];
    out.replaceChildren(
      h('div', { class: 'kpis', style: { marginBottom: '12px' } },
        h('div', { class: 'kpi' }, h('small', {}, 'مسودات لم تُرسل'), h('b', {}, String(cnt('draft').length))),
        h('div', { class: 'kpi' }, h('small', {}, 'مُرسَلة للعميل'), h('b', {}, String(cnt('sent').length))),
        h('div', { class: 'kpi' }, h('small', {}, 'حُوّلت إلى فواتير'), h('b', {}, String(cnt('converted').length))),
        h('div', { class: 'kpi main' }, h('small', {}, 'صافي المسودات المفتوحة'), h('b', {}, num(open.reduce((s, r) => s + Number(r.net_amount), 0))))),
      !list.length ? h('div', { class: 'empty' }, 'لا توجد مسودات في هذه الفترة') : h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, ['الرقم', 'التاريخ', 'النوع', 'العميل', 'المشروع / المرجع', 'الصافي', 'الحالة', 'الفاتورة'].map((x) => h('th', {}, x)))),
        h('tbody', {}, list.map((r) => h('tr', { class: 'clickable' + (r.is_latest ? '' : ' dim'), onclick: () => draftEditor({ id: r.id, onDone: load }) },
          h('td', {}, h('b', { class: 'ltr' }, r.draft_no), r.revision > 1 ? h('span', { class: 'help' }, ` R${r.revision}`) : null,
            ids().length > 1 ? h('div', { class: 'help' }, state.companyName(r.company_id)) : null),
          h('td', {}, fmt.date(r.draft_date)),
          h('td', {}, KIND[r.kind], h('div', { class: 'help' }, TITLE_KIND[r.title_kind] + (r.lang === 'en' ? ' — EN' : ''))),
          h('td', { dir: 'auto' }, r.customer_name),
          h('td', {}, r.contract_no ? `${REF[r.contract_kind] || ''} ${r.contract_no}` : '', r.project_name ? h('div', { class: 'help' }, r.project_name) : null),
          h('td', { class: 'num' }, h('b', {}, num(r.net_amount))),
          h('td', {}, badge(r.state), r.state === 'cancelled' && r.cancel_note ? h('div', { class: 'help' }, r.cancel_note) : null),
          h('td', {}, r.converted_invoice_no ? [r.converted_invoice_no, r.converted_invoice_active === false ? h('span', { class: 'help' }, ' (حُذفت)') : null] : '')))))));
  }
  load();
  const off = state.onCompaniesChange(() => { if (document.body.contains(el)) load(); else off(); });
}

// ---------------------------------------------------------------------
// المحرر: جديد / مسودة (قابل للتعديل) أو عرض (للقراءة مع أزرار الحالة)
//   opts: { id?, company_id?, prefill? (من عرض سعر), saveWith?(p) (حفظ وربط العرض), onDone }
// ---------------------------------------------------------------------
export async function draftEditor(opts = {}) {
  let d = null;
  if (opts.id) {
    const { data, error } = await acc.from('v_sales_drafts').select('*').eq('id', opts.id).single();
    if (error) { toast(error.message, 'bad'); return; }
    d = data;
  }
  const pf = opts.prefill || {};
  const editable = (!d || d.state === 'draft') && state.can('accounting', 2);
  const m = modal({ title: d ? `مسودة ${draftRef(d)}` : 'مسودة فاتورة جديدة', size: 'full' });
  const done = () => opts.onDone?.();

  const companies = ids();
  const coSel = h('select', { class: 'input', disabled: !!d || !editable },
    companies.map((id) => h('option', { value: id, selected: (d?.company_id || opts.company_id) === id }, state.companyName(id))));
  const sel = (opts2, cur) => h('select', { class: 'input' }, opts2.map(([v, t]) => h('option', { value: v, selected: v === cur }, t)));
  const kindSel = sel([['normal', 'مسودة فاتورة عادية'], ['progress', 'مسودة مستخلص (على عقد)']], d?.kind || pf.kind || 'normal');
  const titleSel = sel([['proforma', 'فاتورة مبدئية — Proforma Invoice'], ['draft', 'مسودة — Draft']], d?.title_kind || 'proforma');
  const langSel = sel([['ar', 'عربي'], ['en', 'English']], d?.lang || pf.lang || 'ar');
  const date = h('input', { class: 'input', type: 'date', value: d?.draft_date || today() });
  const custName = h('input', { class: 'input', dir: 'auto', value: d?.customer_name || '' });
  const custVat = h('input', { class: 'input ltr', value: d?.customer_vat || '' });
  const custAddr = h('input', { class: 'input', dir: 'auto', value: d?.customer_address || '' });
  const attention = h('input', { class: 'input', dir: 'auto', value: d?.attention ?? pf.attention ?? '', placeholder: 'اختياري' });
  const subject = h('input', { class: 'input', dir: 'auto', value: d?.subject ?? pf.subject ?? '', placeholder: 'اختياري — مثال: توريد وتركيب هنجر' });
  const refSel = h('select', { class: 'input' });
  const vatOn = h('input', { type: 'checkbox', checked: d ? d.with_vat : pf.with_vat ?? true });
  const rec = h('input', { class: 'input', type: 'number', step: '0.01', placeholder: 'تلقائي', value: d?.recovery ?? '' });
  const ret = h('input', { class: 'input', type: 'number', step: '0.01', placeholder: 'تلقائي', value: d?.retention ?? '' });
  const printNotes = h('textarea', { class: 'input', rows: 3, dir: 'auto', placeholder: 'تُطبع — مثال: بيانات الحساب البنكي أو شروط الدفع' }, d?.print_notes || '');
  const notes = h('input', { class: 'input', value: d?.notes ?? pf.notes ?? '', placeholder: 'لا تُطبع' });
  const slot = { party: h('div'), project: h('div') };
  const itemsBox = h('div'); const prev = h('div'); const langWarn = h('div');
  const err = h('p', { class: 'notice bad', style: { display: 'none', marginTop: '10px' } });
  let items = (d?.items?.length ? d.items : pf.items?.length ? pf.items : [{ description: '', unit: '', qty: 1, price: '' }]).map((x) => ({ ...x }));
  let pk = {}; let contracts = []; let card = null; let hasLetterhead = true; let eqOpts = [];

  const F = (label, input, o = {}) => h('div', { class: 'field' + (o.wide ? ' wide' : ''), style: o.hide ? { display: 'none' } : {} },
    h('label', {}, label, o.req ? h('span', { class: 'req' }, '*') : ''), input, o.help ? h('div', { class: 'help' }, o.help) : null);
  const fields = {};

  async function loadCompany() {
    const co = coSel.value;
    const [lk, cs, lh] = await Promise.all([
      loadLookups(co),
      acc.from('contracts').select('*').eq('company_id', co).in('kind', ['customer', 'po']).order('contract_no'),
      core.from('company_letterheads').select('id').eq('company_id', co).eq('status', 'active').not('image', 'is', null).maybeSingle(),
    ]);
    contracts = cs.data || []; hasLetterhead = !!lh.data; eqOpts = lk.equipment || [];
    pk.party = picker({ options: lk.customers, listKey: 'pf-party', value: d?.party_id || pf.party_id || null, placeholder: 'العميل',
      onChange: async () => { await loadCard(true); fillRefs(); refresh(); } });
    pk.project = picker({ options: lk.projects, listKey: 'pf-proj-' + co, value: d?.project_id || pf.project_id || null, placeholder: 'بدون مشروع', onChange: refresh });
    pk.party.el.disabled = !editable;
    slot.party.replaceChildren(pk.party.el); slot.project.replaceChildren(pk.project.el);
    await loadCard(!d && !pf.customer_name);
    fillRefs();
  }
  // بطاقة العميل: الاسم والرقم الضريبي والعنوان بلغة المستند (تُعبّأ تلقائيًا، وتُعدَّل للمسودة نفسها فقط)
  async function loadCard(fill) {
    card = null;
    if (pk.party?.id) { const { data } = await core.from('parties').select('*').eq('id', pk.party.id).maybeSingle(); card = data; }
    if (fill) fillCustomer(true);
    checkLang();
  }
  function fillCustomer(all) {
    if (!card) { if (all) { custName.value = ''; custVat.value = ''; custAddr.value = ''; } return; }
    const en = langSel.value === 'en';
    custName.value = (en && card.name_en) || card.name || '';
    custAddr.value = (en ? card.address_en || card.address : card.address) || '';
    if (all) custVat.value = card.tax_number || '';
  }
  // تنبيه النص العربي في مستند إنجليزي
  function checkLang() {
    const w = [];
    if (langSel.value === 'en') {
      if (hasArabic(custName.value)) w.push('اسم العميل مكتوب بالعربية' + (card && !card.name_en ? ' (الاسم بالإنجليزية غير مسجّل في بطاقة العميل)' : ''));
      if (hasArabic(custAddr.value)) w.push('عنوان العميل مكتوب بالعربية');
      if (items.some((x) => hasArabic(x.description) || hasArabic(x.unit))) w.push('بعض البنود مكتوبة بالعربية');
      if ([attention, subject, printNotes].some((x) => hasArabic(x.value))) w.push('العناية أو الموضوع أو الملاحظات مكتوبة بالعربية');
      const co = companyInfo(coSel.value);
      if (!hasLetterhead && co && !co.name_en) w.push('الشركة بلا صورة ترويسة واسمها بالإنجليزية غير مسجّل (صفحة الشركات)');
    }
    langWarn.replaceChildren(w.length ? h('div', { class: 'notice warn', style: { marginTop: '8px' } }, 'المستند إنجليزي، لكن: ' + w.join(' • ')) : '');
  }

  function fillRefs() {
    const party = pk.party?.id; const prog = kindSel.value === 'progress';
    const keep = refSel.value || d?.contract_id || '';
    const list = contracts.filter((c) => (!party || c.party_id === party) && (prog || c.kind === 'po') && (c.status === 'active' || c.id === keep));
    refSel.replaceChildren(h('option', { value: '' }, prog ? '— اختر العقد أو أمر الشراء —' : 'بدون أمر شراء'),
      ...list.map((c) => h('option', { value: c.id, selected: c.id === keep }, `${REF[c.kind]} ${c.contract_no}${c.title ? ' — ' + c.title : ''}`)));
    applyRef();
  }
  function applyRef() {
    const c = contracts.find((x) => x.id === refSel.value);
    const prog = kindSel.value === 'progress';
    if (c) { pk.project.set(c.project_id); vatOn.checked = !!c.vat_account_id; }
    pk.project.el.disabled = !!c || !editable;
    vatOn.disabled = !!c || !editable;
    fields.ref.querySelector('label').firstChild.textContent = prog ? 'العقد / أمر الشراء' : 'أمر الشراء';
    fields.rec.style.display = fields.ret.style.display = prog ? '' : 'none';
    refresh();
  }

  const amount = (x) => Math.round((Number(x.qty) || 0) * (Number(x.price) || 0) * 100) / 100;
  function drawItems() {
    const unitList = h('datalist', { id: 'pf-units' }, UNITS[langSel.value].map((u) => h('option', { value: u })));
    const row = (x, i) => {
      const inp = (k, o = {}) => {
        const e = h(o.area ? 'textarea' : 'input', { class: 'input', type: o.num ? 'number' : 'text', step: o.num ? 'any' : null, rows: o.area ? 1 : null, dir: o.num ? null : 'auto',
          value: x[k] ?? '', disabled: !editable, placeholder: o.ph || '', list: o.list || null, style: o.area ? { resize: 'vertical', minHeight: '34px' } : {} });
        if (o.area) e.value = x[k] ?? '';
        e.addEventListener('input', () => { x[k] = e.value; sumCell.textContent = num(amount(x)); refresh(); });
        e.addEventListener('change', checkLang);
        return e;
      };
      const sumCell = h('td', { class: 'num' }, num(amount(x)));
      // المعدة (ملاحظة 21): داخلية — لا تُطبع، وتنتقل لفاتورة المبيعات عند التحويل
      const eqPk = picker({ options: eqOpts, listKey: 'pf-eq', value: x.equipment_id || null, placeholder: 'بدون معدة', onChange: (o) => { x.equipment_id = o?.id || null; } });
      eqPk.el.disabled = !editable;
      return h('tr', {},
        h('td', { style: { width: '34px', textAlign: 'center' } }, String(i + 1)),
        h('td', {}, inp('description', { ph: 'البيان', area: true })),
        h('td', { style: { width: '110px' } }, inp('unit', { ph: 'الوحدة', list: 'pf-units' })),
        h('td', { style: { width: '100px' } }, inp('qty', { num: true })), h('td', { style: { width: '140px' } }, inp('price', { num: true })), sumCell,
        h('td', { style: { minWidth: '170px' } }, eqPk.el),
        h('td', { style: { width: '70px' } }, editable ? h('div', { style: { display: 'flex', gap: '2px' } },
          i > 0 ? h('button', { class: 'btn ghost', title: 'لأعلى', onclick: () => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; drawItems(); } }, '↑') : null,
          items.length > 1 ? h('button', { class: 'btn ghost', title: 'حذف البند', onclick: () => { items.splice(i, 1); drawItems(); refresh(); } }, '×') : null) : null));
    };
    itemsBox.replaceChildren(unitList, h('div', { class: 'table-wrap' }, h('table', { class: 'grid report' },
      h('thead', {}, h('tr', {}, ['م', 'البيان', 'الوحدة', 'الكمية', 'سعر الوحدة', 'الإجمالي', 'المعدة (داخلي)', ''].map((x) => h('th', {}, x)))),
      h('tbody', {}, items.map(row)))),
    editable ? h('button', { class: 'btn ghost', style: { marginTop: '6px' }, onclick: () => { items.push({ description: '', unit: items[items.length - 1]?.unit || '', qty: 1, price: '' }); drawItems(); } }, '＋ بند') : '');
  }

  const payload = () => ({
    id: d?.id, company_id: coSel.value, kind: kindSel.value, title_kind: titleSel.value, lang: langSel.value, draft_date: date.value,
    party_id: pk.party?.id || null, customer_name: custName.value, customer_vat: custVat.value, customer_address: custAddr.value,
    attention: attention.value, subject: subject.value, project_id: pk.project?.id || null, contract_id: refSel.value || null,
    items: items.map((x) => ({ description: x.description, unit: x.unit, qty: x.qty, price: x.price, equipment_id: x.equipment_id || null, account_id: x.account_id || null })), with_vat: vatOn.checked,
    recovery: rec.value === '' ? null : Number(rec.value), retention: ret.value === '' ? null : Number(ret.value),
    print_notes: printNotes.value, notes: notes.value,
  });

  // الحسبة من الخادم (نفس حسبة فاتورة المبيعات)
  let pt;
  function refresh() {
    if (d && !editable) { drawCalc(d); return; }
    clearTimeout(pt);
    pt = setTimeout(async () => {
      const p = payload();
      if (!p.party_id || !p.items.some((x) => Number(x.price) > 0) || (p.kind === 'progress' && !p.contract_id)) {
        prev.replaceChildren(h('div', { class: 'help', style: { marginTop: '10px' } },
          p.kind === 'progress' && !p.contract_id ? 'اختر العميل والعقد واكتب البنود لتظهر الحسبة' : 'اختر العميل واكتب البنود لتظهر الحسبة'));
        return;
      }
      try {
        const r = await rpc('save_sales_draft', { p, p_preview: true }, 'accounting');
        const c = r.calc;
        drawCalc({ work_amount: c.work, recovery_amount: c.recovery, retention_amount: c.retention, vat_base: c.vat_base, vat_amount: c.vat, vat_rate: c.vat_rate,
          net_amount: c.net, contract_value: c.contract_value, prev_work: c.prev_work, bill_seq: c.bill_seq, kind: p.kind, over: c.over });
      } catch (e) { prev.replaceChildren(h('div', { class: 'notice bad', style: { marginTop: '10px' } }, e.message)); }
    }, 300);
  }
  function drawCalc(x) {
    const R = (label, v, o = {}) => h('tr', { class: o.grand ? 'grand' : '' }, h('td', {}, label), h('td', { class: 'num' }, o.grand ? h('b', {}, num(v)) : num(v)));
    const W = Number(x.work_amount), Rv = Number(x.recovery_amount), T = Number(x.retention_amount), V = Number(x.vat_amount), N = Number(x.net_amount);
    const pct = Math.round(Number(x.vat_rate) * 100);
    prev.replaceChildren(
      Number(x.over) > 0 ? h('div', { class: 'notice warn', style: { marginTop: '12px' } }, `⚠ ستتجاوز هذه الفاتورة قيمة أمر الشراء بمبلغ ${num(x.over)} (للتنبيه فقط — المسودة لا تخصم من أمر الشراء)`) : '',
      (x.kind || d?.kind) === 'progress' ? h('div', { class: 'kpis', style: { marginTop: '12px' } },
        h('div', { class: 'kpi' }, h('small', {}, 'قيمة العقد'), h('b', {}, num(x.contract_value))),
        h('div', { class: 'kpi' }, h('small', {}, 'المنفّذ سابقًا'), h('b', {}, num(x.prev_work))),
        h('div', { class: 'kpi' }, h('small', {}, `أعمال هذا المستخلص (رقم ${x.bill_seq || ''})`), h('b', {}, num(W))),
        h('div', { class: 'kpi' }, h('small', {}, 'إجمالي المنفّذ حتى تاريخه'), h('b', {}, num(Number(x.prev_work) + W)))) : '',
      h('table', { class: 'grid report', style: { maxWidth: '460px', marginInlineStart: 'auto', marginTop: '12px' } }, h('tbody', {},
        R(Rv || T ? 'قيمة الأعمال' : 'الإجمالي قبل الضريبة', W),
        Rv ? R('يُخصم: استرداد الدفعة المقدمة', -Rv) : null, Rv ? R('الخاضع للضريبة', Number(x.vat_base)) : null,
        R(pct ? `ضريبة القيمة المضافة ${pct}%` : 'بدون ضريبة', V),
        T ? R('يُخصم: حجز الضمان', -T) : null,
        R(Rv || T ? 'الصافي المستحق' : 'الإجمالي شامل الضريبة', N, { grand: true }))),
      h('div', { class: 'help', style: { textAlign: 'end', marginTop: '4px' } }, N > 0 ? amountInWords(N) : ''));
  }

  // الشكل
  if (d) {
    const info = [badge(d.state), ` ${draftRef(d)} — ${state.companyName(d.company_id)}`,
      d.quote_no ? ` — من عرض السعر ${d.quote_no}` : '',
      d.converted_invoice_no ? ` — حُوّلت إلى الفاتورة ${d.converted_invoice_no}${d.converted_invoice_active === false ? ' (حُذفت — يمكن التحويل من جديد)' : ''}` : '',
      d.state === 'cancelled' && d.cancel_note ? ` — سبب الإلغاء: ${d.cancel_note}` : '',
      !d.is_latest ? ' — توجد مراجعة أحدث من هذه المسودة' : ''];
    m.body.append(h('div', { class: 'notice', style: { marginBottom: '12px' } }, ...info));
  }
  fields.ref = F('أمر الشراء', refSel);
  fields.rec = F('استرداد الدفعة المقدمة', rec, { help: 'فارغ = حسب نسبة العقد' });
  fields.ret = F('حجز الضمان', ret, { help: 'فارغ = حسب نسبة العقد' });
  m.body.append(
    h('div', { class: 'notice', style: { marginBottom: '12px' } }, 'المسودة تُرسل للعميل للمراجعة قبل إصدار الفاتورة الضريبية من المنارة. ليست مستندًا ضريبيًا، ولا تنشئ أي قيد، ولا تؤثر على رصيد العميل أو أمر الشراء.'),
    h('div', { class: 'form-grid' },
      F('الشركة', coSel, { req: true }), F('نوع المسودة', kindSel, { req: true }),
      F('العنوان المطبوع', titleSel, { req: true }), F('لغة المستند', langSel, { req: true, help: 'يصدر المستند كله بهذه اللغة' }),
      F('التاريخ', date, { req: true }), F('العميل', slot.party, { req: true }),
      F('الاسم في المستند', custName, { req: true, help: 'من بطاقة العميل — التعديل هنا لهذه المسودة فقط' }), F('الرقم الضريبي للعميل', custVat),
      F('عنوان العميل', custAddr, { wide: true }),
      fields.ref, F('المشروع', slot.project), fields.rec, fields.ret,
      F('عناية', attention), F('الموضوع', subject)),
    langWarn,
    h('div', { class: 'section-title' }, 'البنود'), itemsBox,
    h('div', { class: 'toolbar', style: { margin: '10px 0' } }, h('label', { class: 'check' }, vatOn, 'إضافة ضريبة القيمة المضافة'),
      h('span', { class: 'help' }, 'مع العقد أو أمر الشراء: الضريبة حسب العقد')),
    prev,
    h('div', { class: 'form-grid', style: { marginTop: '12px' } }, F('ملاحظات تُطبع', printNotes, { wide: true }), F('ملاحظات داخلية', notes, { wide: true })),
    err);
  [kindSel, titleSel, langSel, date, custName, custVat, custAddr, attention, subject, refSel, vatOn, rec, ret, printNotes, notes].forEach((x) => { x.disabled = x.disabled || !editable; });
  kindSel.onchange = fillRefs;
  refSel.onchange = applyRef;
  langSel.onchange = () => { fillCustomer(false); drawItems(); checkLang(); };
  [custName, custAddr, attention, subject, printNotes].forEach((x) => x.addEventListener('change', checkLang));
  [date, vatOn, rec, ret].forEach((x) => x.addEventListener(x === vatOn ? 'change' : 'input', refresh));
  coSel.onchange = async () => { await loadCompany(); refresh(); };
  await loadCompany();
  drawItems();
  refresh();

  const run = async (fn, ok) => { err.style.display = 'none'; try { const r = await fn(); if (ok) toast(ok, 'ok'); return r ?? true; } catch (e) { err.textContent = e.message; err.style.display = ''; return null; } };
  const reopen = (id) => { m.close(); done(); draftEditor({ id, onDone: opts.onDone }); };
  const fetchRow = async (id) => (await acc.from('v_sales_drafts').select('*').eq('id', id).single()).data;
  const save = async (then) => {
    if (langSel.value === 'en' && langWarn.textContent && then && !(await confirmDialog(langWarn.textContent + ' — هل تريد المتابعة؟', { ok: 'نعم، أكمل' }))) return;
    const r = await run(() => (opts.saveWith && !d ? opts.saveWith(payload()) : rpc('save_sales_draft', { p: payload(), p_preview: false }, 'accounting')));
    if (!r) return;
    if (then === 'send') { if (!(await run(() => rpc('send_sales_draft', { p_id: r.id }, 'accounting'), `حُفظت ${r.draft_no} وعُلّمت كمُرسَلة`))) return; }
    else toast(`حُفظت المسودة ${r.draft_no}`, 'ok');
    const row = then ? await fetchRow(r.id) : null;
    if (then === 'convert' && row) { m.close(); done(); convertDraft(row, opts.onDone); return; }
    if ((then === 'print' || then === 'send') && row) printDraft(row);
    reopen(r.id);
  };

  const btns = [];
  const lvl2 = state.can('accounting', 2);
  if (editable) {
    btns.push(h('button', { class: 'btn primary', onclick: () => save('send') }, 'حفظ وطباعة وتعليم كمُرسَلة'),
      h('button', { class: 'btn', onclick: () => save('print') }, 'حفظ وطباعة'), h('button', { class: 'btn', onclick: () => save() }, 'حفظ'));
    if (d) {
      btns.push(h('button', { class: 'btn accent', onclick: () => save('convert') }, 'حفظ وتحويل إلى فاتورة'),
        h('button', { class: 'btn ghost', onclick: () => cancelDraft(d) }, 'إلغاء المسودة'));
    }
  }
  if (d && !editable) btns.push(h('button', { class: 'btn primary', onclick: () => printDraft(d) }, 'طباعة / PDF'));
  if (d && lvl2 && d.state === 'sent' && d.is_latest) {
    btns.push(h('button', { class: 'btn accent', onclick: () => { m.close(); convertDraft(d, opts.onDone); } }, 'تحويل إلى فاتورة'),
      h('button', { class: 'btn', onclick: async () => { const id = await run(() => rpc('revise_sales_draft', { p_id: d.id }, 'accounting'), 'أُنشئت مراجعة جديدة بالرقم نفسه — عدّلها ثم أرسلها'); if (id) reopen(id); } }, 'مراجعة جديدة (تعديل)'),
      h('button', { class: 'btn ghost', onclick: () => cancelDraft(d) }, 'إلغاء'));
  }
  if (d && lvl2 && d.state === 'converted' && d.converted_invoice_active === false && d.is_latest) {
    btns.push(h('button', { class: 'btn accent', onclick: () => { m.close(); convertDraft(d, opts.onDone); } }, 'تحويل إلى فاتورة من جديد'));
  }
  if (d?.converted_id && d.converted_invoice_active !== false) {
    btns.push(h('button', { class: 'btn', onclick: () => { m.close(); salesEditor({ id: d.converted_id, onDone: opts.onDone }); } }, `فتح الفاتورة ${d.converted_invoice_no}`));
  }
  btns.push(h('button', { class: 'btn', onclick: m.close }, 'إغلاق'));
  m.foot.append(...btns);

  async function cancelDraft(x) {
    const reason = await askReason(`إلغاء ${draftRef(x)}`, { ok: 'إلغاء المسودة', note: 'تبقى في الأرشيف بحالة «ملغاة» ويبقى رقمها محجوزًا' });
    if (!reason) return;
    if (await run(() => rpc('cancel_sales_draft', { p_id: x.id, p_reason: reason }, 'accounting'), 'أُلغيت المسودة')) { m.close(); done(); }
  }
}

// ---------------------------------------------------------------------
// التحويل: تُفتح فاتورة المبيعات معبّأة من المسودة، ويكتب المستخدم رقم المنارة. الحفظ والربط في عملية واحدة على الخادم.
// ---------------------------------------------------------------------
export function convertDraft(d, onDone) {
  salesEditor({
    company_id: d.company_id, contract_id: d.contract_id || undefined, bill_kind: d.contract_id ? 'progress' : undefined,
    prefill: {
      party_id: d.party_id, project_id: d.project_id, no_vat: !d.contract_id && !d.with_vat,
      items: (d.items || []).map((x) => ({ description: [x.description, x.unit ? `(${x.unit})` : ''].filter(Boolean).join(' '), qty: x.qty, price: x.price,
        equipment_id: x.equipment_id || null, account_id: x.account_id || undefined })),
      recovery: d.recovery, retention: d.retention, notes: `من المسودة ${draftRef(d)}`,
      compare_net: Number(d.net_amount), compare_label: draftRef(d),
    },
    saveWith: (p) => rpc('convert_sales_draft', { p_draft: d.id, p_invoice: p }, 'accounting'),
    onDone,
  });
}

// ---------------------------------------------------------------------
// الطباعة على ترويسة الشركة → PDF (عربي أو إنجليزي بالكامل)
// ---------------------------------------------------------------------
const TITLES = {
  ar: { normal: { proforma: 'فاتورة مبدئية', draft: 'مسودة فاتورة' }, progress: { proforma: 'مستخلص مبدئي', draft: 'مسودة مستخلص' } },
  en: { normal: { proforma: 'Proforma Invoice', draft: 'Draft Invoice' }, progress: { proforma: 'Proforma Progress Invoice', draft: 'Draft Progress Invoice' } },
};
const LBL = {
  ar: {
    to: 'إلى السادة /', respected: 'المحترمين', vat: 'الرقم الضريبي', address: 'العنوان', attn: 'عناية', project: 'المشروع',
    no: 'الرقم', date: 'التاريخ', po: 'أمر الشراء', contract: 'العقد', claim: 'رقم المستخلص', subject: 'الموضوع',
    cols: ['م', 'البيان', 'الوحدة', 'الكمية', 'سعر الوحدة', 'الإجمالي'],
    subtotal: 'الإجمالي قبل الضريبة', vatRow: (p) => `ضريبة القيمة المضافة ${p}%`, vatNone: 'ضريبة القيمة المضافة', notIncl: 'لا تشمل',
    total: 'الإجمالي شامل الضريبة', totalNoVat: 'الإجمالي',
    contractValue: 'قيمة العقد', prevWork: 'المنفّذ سابقًا', thisClaim: 'أعمال هذا المستخلص', cumulative: 'إجمالي المنفّذ حتى تاريخه',
    work: 'قيمة الأعمال', recovery: 'يُخصم: استرداد الدفعة المقدمة', taxable: 'الخاضع للضريبة', retention: (p) => `يُخصم: حجز الضمان${p ? ` ${p}%` : ''}`, net: 'الصافي المستحق',
    words: 'المبلغ كتابةً: ', notes: 'ملاحظات', regards: 'وتفضلوا بقبول فائق الاحترام والتقدير،', sign: 'التوقيع والختم',
    notTax: 'هذا المستند ليس فاتورة ضريبية', currency: 'المبالغ بالريال السعودي', cr: 'س.ت', tel: 'هاتف',
  },
  en: {
    to: 'To:', respected: '', vat: 'VAT No.', address: 'Address', attn: 'Attn.', project: 'Project',
    no: 'No.', date: 'Date', po: 'PO No.', contract: 'Contract No.', claim: 'Claim No.', subject: 'Subject',
    cols: ['#', 'Description', 'Unit', 'Qty', 'Unit Price', 'Amount'],
    subtotal: 'Subtotal (excl. VAT)', vatRow: (p) => `VAT ${p}%`, vatNone: 'VAT', notIncl: 'Not included',
    total: 'Total (incl. VAT)', totalNoVat: 'Total',
    contractValue: 'Contract Value', prevWork: 'Previous Work Done', thisClaim: 'This Claim', cumulative: 'Cumulative Work Done',
    work: 'Work Value', recovery: 'Less: Advance Payment Recovery', taxable: 'Taxable Amount', retention: (p) => `Less: Retention${p ? ` ${p}%` : ''}`, net: 'Net Amount Due',
    words: 'Amount in words: ', notes: 'Notes', regards: 'Best regards,', sign: 'Signature & Stamp',
    notTax: 'This document is not a tax invoice', currency: 'Amounts in Saudi Riyals (SAR)', cr: 'CR', tel: 'Tel',
  },
};

export async function printDraft(d) {
  await refreshCompanies();
  const { data: lh } = await core.from('company_letterheads').select('*').eq('company_id', d.company_id).eq('status', 'active').maybeSingle();
  const co = companyInfo(d.company_id) || {};
  const en = d.lang === 'en';
  const L = LBL[en ? 'en' : 'ar'];
  const hasLh = !!lh?.image;
  const top = hasLh ? Number(lh.top_mm) : 12, bottom = hasLh ? Number(lh.bottom_mm) : 12, side = hasLh ? Number(lh.side_mm) : 14;
  document.getElementById('print-area')?.remove();
  document.getElementById('print-page')?.remove();
  const coName = (en && co.name_en) || co.name || '';
  const coAddr = (en ? co.address_en || co.address : co.address) || '';
  const meta = (k, v) => h('tr', {}, h('th', {}, k), h('td', {}, v));
  const W = Number(d.work_amount), R = Number(d.recovery_amount), T = Number(d.retention_amount), V = Number(d.vat_amount), N = Number(d.net_amount);
  const vatPct = Math.round(Number(d.vat_rate) * 100);
  const retPct = Number(d.retention_pct) && Math.abs(W * Number(d.retention_pct) / 100 - T) < 0.01 ? String(Number(d.retention_pct)) : '';
  const neg = (v) => '(' + num(v) + ')';
  const prog = d.kind === 'progress';
  const tRow = (label, v, grand) => h('tr', { class: grand ? 'grand' : '' }, h('th', {}, label), h('td', {}, v));
  const content = h('div', { class: 'qt-body' },
    hasLh ? null : h('div', { class: 'qt-plainhead' },
      brand.logo ? h('img', { class: 'rp-logo', src: brand.logo, alt: '' }) : null,
      h('div', {}, h('div', { class: 'rp-co' }, coName), h('div', { class: 'rp-meta' },
        [co.cr_number && `${L.cr}: ${co.cr_number}`, co.vat_number && `${L.vat}: ${co.vat_number}`, coAddr, co.phone && `${L.tel}: ${co.phone}`].filter(Boolean).join(' — ')))),
    h('div', { class: 'qt-title' }, TITLES[en ? 'en' : 'ar'][d.kind][d.title_kind]),
    h('div', { class: 'pf-nottax' }, L.notTax),
    h('div', { class: 'qt-top' },
      h('div', { class: 'qt-to' },
        h('div', {}, L.to, ' ', h('b', {}, d.customer_name), L.respected ? ' ' + L.respected : ''),
        d.customer_vat ? h('div', { class: 'qt-small' }, `${L.vat}: `, h('span', { class: 'ltr' }, d.customer_vat)) : null,
        d.customer_address ? h('div', { class: 'qt-small' }, `${L.address}: ${d.customer_address}`) : null,
        d.attention ? h('div', {}, `${L.attn}: ${d.attention}`) : null,
        d.project_name ? h('div', {}, `${L.project}: ${d.project_name}`) : null),
      h('table', { class: 'qt-meta' }, h('tbody', {},
        meta(L.no, h('span', { class: 'ltr' }, d.draft_no + (d.revision > 1 ? ` / R${d.revision}` : ''))),
        meta(L.date, fmt.date(d.draft_date) + (!en && brand.hijri ? ` — ${hijri(new Date(d.draft_date + 'T12:00:00'))}` : '')),
        d.contract_no ? meta(d.contract_kind === 'po' ? L.po : L.contract, h('span', { class: 'ltr' }, d.contract_no)) : null,
        prog && d.bill_seq ? meta(L.claim, String(d.bill_seq)) : null))),
    d.subject ? h('div', { class: 'qt-subject' }, `${L.subject}: `, h('b', {}, d.subject)) : null,
    h('table', { class: 'qt-items' },
      h('thead', {}, h('tr', {}, L.cols.map((x) => h('th', {}, x)))),
      h('tbody', {}, (d.items || []).map((x, i) => h('tr', {},
        h('td', { class: 'c' }, String(i + 1)), h('td', { class: 'desc' }, x.description), h('td', { class: 'c' }, x.unit || ''),
        h('td', { class: 'n' }, qty(x.qty)), h('td', { class: 'n' }, num(x.price)), h('td', { class: 'n' }, num(x.amount ?? Number(x.qty) * Number(x.price))))))),
    h('div', { class: 'qt-small', style: { marginTop: '1mm' } }, L.currency),
    prog ? h('table', { class: 'qt-items pf-progress' },
      h('thead', {}, h('tr', {}, [L.contractValue, L.prevWork, L.thisClaim, L.cumulative].map((x) => h('th', {}, x)))),
      h('tbody', {}, h('tr', {}, [d.contract_value, d.prev_work, W, Number(d.prev_work) + W].map((v) => h('td', { class: 'n c' }, num(v)))))) : null,
    h('div', { class: 'qt-sum' },
      h('div', { class: 'qt-words' }, h('b', {}, L.words), en ? amountInWordsEn(N) : amountInWords(N)),
      h('table', { class: 'qt-totals' }, h('tbody', {},
        tRow(R || T ? L.work : L.subtotal, num(W)),
        R ? tRow(L.recovery, neg(R)) : null,
        R ? tRow(L.taxable, num(d.vat_base)) : null,
        tRow(vatPct ? L.vatRow(vatPct) : L.vatNone, vatPct ? num(V) : L.notIncl),
        T ? tRow(L.retention(retPct), neg(T)) : null,
        tRow(R || T ? L.net : vatPct ? L.total : L.totalNoVat, num(N), true)))),
    d.print_notes ? h('div', { class: 'qt-terms' }, h('div', { class: 'qt-h' }, L.notes), h('div', { class: 'qt-pre' }, d.print_notes)) : null,
    h('div', { class: 'qt-sign' },
      h('div', {}, L.regards),
      h('div', { class: 'qt-signer' }, h('div', {}, coName), lh?.signer ? h('b', {}, lh.signer) : null, lh?.signer_title ? h('div', {}, lh.signer_title) : null,
        h('div', { class: 'qt-line' }, L.sign))));
  const area = h('div', { id: 'print-area', class: 'qt', dir: en ? 'ltr' : 'rtl', lang: en ? 'en' : 'ar' },
    hasLh ? h('img', { class: 'qt-bg', src: lh.image, alt: '' }) : null,
    h('table', { class: 'qt-frame' },
      h('thead', {}, h('tr', {}, h('td', { style: { height: top + 'mm' } }))),
      h('tfoot', {}, h('tr', {}, h('td', { style: { height: bottom + 'mm' } }))),
      h('tbody', {}, h('tr', {}, h('td', { style: { padding: `0 ${side}mm` } }, content)))));
  const page = h('style', { id: 'print-page' }, '@media print { @page { size: A4 portrait; margin: 0; } }');
  document.head.append(page);
  document.body.append(area);
  const oldTitle = document.title;
  document.title = `${d.draft_no}${d.revision > 1 ? '-R' + d.revision : ''} ${d.customer_name}`.replace(/[\\/:*?"<>|]/g, '-');
  document.body.classList.add('printing');
  const fin = () => { document.body.classList.remove('printing'); area.remove(); page.remove(); document.title = oldTitle; window.removeEventListener('afterprint', fin); };
  window.addEventListener('afterprint', fin);
  const img = area.querySelector('.qt-bg');
  if (img && !img.complete) await new Promise((r) => { img.onload = img.onerror = r; setTimeout(r, 3000); });
  setTimeout(() => window.print(), 80);
}
