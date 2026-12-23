// فواتير المبيعات والإشعارات الدائنة
//   الفاتورة الرسمية تصدر من المنارة: تُسجَّل هنا برقمها وتُربط بالعقد أو أمر الشراء والمشروع.
//   مسودة ← إرسال للاعتماد (تظهر في القيود المقترحة) ← الاعتماد = قيد + احتسابها على العقد/أمر الشراء
import { acc, rpc, selectAll } from '../../shared/sb.js';
import { h, fmt, modal, toast, confirmDialog, askReason } from '../../shared/ui.js';
import { state } from '../../shared/state.js';
import { loadLookups, picker, today } from './lookups.js';
import { N, dateInput } from './reports.js';
import { openEntry } from './register.js';
import { invKey } from '../../shared/invkey.js';

const ids = () => (state.selectedCompanies.length ? state.selectedCompanies : state.companies().map((c) => c.id));
const STATE = {
  draft: ['مسودة', ''], submitted: ['بانتظار الاعتماد', 'warn'], approved: ['معتمدة', 'ok'], rejected: ['مرفوضة', 'bad'], cancelled: ['ملغية', 'bad'],
};
const BK = { normal: 'فاتورة', progress: 'مستخلص', advance: 'دفعة مقدمة', release: 'فك محتجز' };
const REF = { customer: 'عقد', po: 'أمر شراء' };
const badge = (s) => h('span', { class: 'badge ' + (STATE[s]?.[1] || '') }, STATE[s]?.[0] || s);
const accId = (id) => (id && String(id).startsWith('p:') ? String(id).split(':')[2] : id || null);
const near0 = (v) => Math.abs(Number(v) || 0) < 0.005;

// حالة السداد بالصافي (مثل كشف الحساب ولوحة التحكم): Map(id ← { amount, remaining, paid }) — null إذا لم يُطبَّق التحديث 041
async function paidStatus(list) {
  const out = new Map();
  try {
    for (let i = 0; i < list.length; i += 500) {
      const res = await rpc('sales_paid_status', { p_ids: list.slice(i, i + 500) }, 'accounting');
      (res || []).forEach((x) => out.set(x.sales_id, { amount: Number(x.amount), remaining: Number(x.remaining), paid: Number(x.amount) - Number(x.remaining) }));
    }
  } catch { return null; }
  return out;
}
// الفواتير المربوطة بعقد/أمر شراء بعد الاعتماد (contract_links): Map(قيد الفاتورة ← [روابط])
async function linksByEntry(companyIds) {
  const [{ data: ls }, { data: cs }] = await Promise.all([
    selectAll(() => acc.from('contract_links').select('id, contract_id, entry_id, invoice_no, net_amount, created_at').in('company_id', companyIds).eq('status', 'active').order('id')),
    selectAll(() => acc.from('contracts').select('id, contract_no, kind, title').in('company_id', companyIds).order('id')),
  ]);
  const cmap = new Map((cs || []).map((c) => [c.id, c]));
  const out = new Map();
  (ls || []).forEach((l) => { if (!out.has(l.entry_id)) out.set(l.entry_id, []); out.get(l.entry_id).push({ ...l, contract: cmap.get(l.contract_id) }); });
  return out;
}
const linkText = (k) => `${REF[k.contract?.kind] || 'عقد'} ${k.contract?.contract_no || ''}`;

// خلية «الباقي»: بالصافي، ومعه تحته الباقي المربوط برقم الفاتورة إذا اختلف
function leftCell(r, st) {
  const strictLeft = Number(r.net_amount) - Number(r.settled || 0);
  if (!st) return near0(strictLeft) ? h('span', { class: 'badge ok' }, 'مسددة') : N(strictLeft);
  const tip = `بالصافي (مثل كشف الحساب): المسدد ${fmt.num(st.paid)} — الباقي ${fmt.num(st.remaining)}\n`
    + `بالربط برقم الفاتورة فقط: المسدد ${fmt.num(r.settled || 0)} — الباقي ${fmt.num(strictLeft)}\n`
    + 'الفرق = تحصيل أو رصيد دائن للعميل دون رقم فاتورة، يُخصم من أقدم فواتيره.';
  const main = near0(st.remaining) ? h('span', { class: 'badge ok' }, 'مسددة')
    : st.remaining < 0 ? h('span', { class: 'badge warn' }, 'زيادة ' + fmt.num(-st.remaining))
      : [N(st.remaining), st.paid > 0.005 ? h('span', { class: 'badge warn', style: { marginInlineStart: '6px' } }, 'جزئي') : null];
  return h('span', { title: tip }, main, Math.abs(strictLeft - st.remaining) > 0.005 ? h('div', { class: 'help' }, 'بالرقم: ' + fmt.num(strictLeft)) : null);
}

// ---------------------------------------------------------------------
// القائمة
// ---------------------------------------------------------------------
export function renderSales(el) {
  const y = new Date().getFullYear();
  const from = dateInput(`${y}-01-01`), to = dateInput(`${y}-12-31`);
  const typeSel = h('select', { class: 'input', style: { width: 'auto' } },
    h('option', { value: '' }, 'الفواتير والإشعارات'), h('option', { value: 'invoice' }, 'الفواتير'), h('option', { value: 'credit_note' }, 'الإشعارات الدائنة'));
  const stSel = h('select', { class: 'input', style: { width: 'auto' } }, h('option', { value: '' }, 'كل الحالات'),
    Object.entries(STATE).map(([k, [t]]) => h('option', { value: k }, t)));
  const q = h('input', { class: 'input', placeholder: 'رقم الفاتورة أو العميل أو المشروع', style: { width: '240px' } });
  const out = h('div');
  const lvl2 = state.can('accounting', 2);
  el.replaceChildren(
    h('div', { class: 'card', style: { marginBottom: '12px' } }, h('div', { class: 'toolbar' },
      h('label', {}, 'من'), from, h('label', {}, 'إلى'), to, typeSel, stSel, q, h('div', { class: 'grow' }),
      lvl2 ? h('button', { class: 'btn primary', onclick: () => salesEditor({ onDone: load }) }, '＋ فاتورة') : null,
      lvl2 ? h('button', { class: 'btn', onclick: () => salesEditor({ doc_type: 'credit_note', onDone: load }) }, '＋ إشعار دائن') : null)),
    out);
  [from, to, typeSel, stSel].forEach((x) => x.addEventListener('change', load));
  let t; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(draw, 200); });
  let rows = []; let status = null; let links = new Map(); let supAcc = new Set();
  const linkOf = (r) => (r.entry_id && !r.contract_id ? links.get(r.entry_id)?.[0] : null);

  async function load() {
    out.replaceChildren(h('div', { class: 'empty' }, 'جارٍ التحميل…'));
    let qq = acc.from('v_sales_invoices').select('*').in('company_id', ids()).gte('invoice_date', from.value).lte('invoice_date', to.value)
      .order('invoice_date', { ascending: false }).order('created_at', { ascending: false }).limit(2000);
    if (typeSel.value) qq = qq.eq('doc_type', typeSel.value);
    const { data, error } = await qq;
    if (error) { out.replaceChildren(h('div', { class: 'notice bad' }, error.message)); return; }
    rows = data;
    const accIds = [...new Set(rows.map((r) => r.party_account_id).filter(Boolean))];
    const sa = accIds.length ? await acc.from('accounts').select('id').in('id', accIds).eq('account_type', 'liability') : { data: [] };
    supAcc = new Set((sa.data || []).map((x) => x.id));
    const appr = rows.filter((r) => r.doc_type === 'invoice' && r.display_state === 'approved' && !supAcc.has(r.party_account_id));
    const [st, lk2] = await Promise.all([paidStatus(appr.map((r) => r.id)), linksByEntry(ids()).catch(() => new Map())]);
    status = st; links = lk2;
    draw();
  }
  function draw() {
    const nq = q.value.trim().toLowerCase();
    const list = rows.filter((r) => (!stSel.value || r.display_state === stSel.value)
      && (!nq || [r.invoice_no, r.party_name, r.project_code, r.project_name, r.contract_no, linkOf(r)?.contract?.contract_no].some((v) => String(v || '').toLowerCase().includes(nq))));
    const cnt = (s) => rows.filter((r) => r.display_state === s).length;
    const appr = rows.filter((r) => r.display_state === 'approved');
    const sgn = (r) => (r.doc_type === 'credit_note' ? -1 : 1);
    const remaining = appr.filter((r) => r.doc_type === 'invoice' && !supAcc.has(r.party_account_id)).reduce((s, r) => {
      const st = status?.get(r.id);
      return s + (st ? Math.max(st.remaining, 0) : Number(r.net_amount) - Number(r.settled || 0));
    }, 0);
    out.replaceChildren(
      ...(rows.length >= 2000 ? [h('div', { class: 'notice bad', style: { marginBottom: '10px' } }, 'الفترة فيها أكثر من 2,000 مستند: المعروض والمؤشرات لآخر 2,000 فقط — ضيّق الفترة')] : []),
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi' }, h('small', {}, 'مسودات'), h('b', {}, String(cnt('draft') + cnt('rejected'))), h('span', {}, cnt('rejected') ? `منها ${cnt('rejected')} مرفوضة` : '')),
        h('div', { class: 'kpi' }, h('small', {}, 'بانتظار الاعتماد'), h('b', {}, String(cnt('submitted')))),
        h('div', { class: 'kpi' }, h('small', {}, 'صافي المعتمد في الفترة'), h('b', {}, fmt.num(appr.reduce((s, r) => s + sgn(r) * Number(r.net_amount), 0)))),
        h('div', { class: 'kpi main', title: status ? 'بالصافي مثل كشف الحساب: أي تحصيل دون رقم فاتورة يُخصم من أقدم فواتير العميل' : '' },
          h('small', {}, 'الباقي على العملاء من فواتير الفترة'), h('b', {}, fmt.num(remaining)))),
      h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 'grid report' },
        h('thead', {}, h('tr', {}, ['الرقم', 'التاريخ', 'العميل', 'المشروع', 'المرجع', 'النوع', 'الصافي', 'المسدد', 'الباقي', 'الحالة'].map((x) => h('th', {}, x)))),
        h('tbody', {}, list.length ? list.map((r) => {
          const sup = supAcc.has(r.party_account_id);
          const isOpen = r.doc_type === 'invoice' && r.display_state === 'approved' && !sup;
          const st = isOpen ? status?.get(r.id) : null;
          const ln = linkOf(r);
          return h('tr', { class: r.display_state === 'cancelled' ? 'cancelled' : '', onclick: () => salesEditor({ id: r.id, onDone: load }) },
            h('td', {}, h('b', { class: 'ltr' }, r.invoice_no), ids().length > 1 ? h('div', { class: 'help' }, state.companyName(r.company_id)) : null),
            h('td', {}, fmt.date(r.invoice_date)), h('td', {}, r.party_name), h('td', {}, r.project_code ? `${r.project_code} — ${r.project_name}` : ''),
            h('td', {}, r.contract_no ? `${REF[r.contract_kind] || ''} ${r.contract_no}` : ln ? h('span', { title: 'رُبطت بعد الاعتماد' }, linkText(ln), h('span', { class: 'help' }, ' (ربط)'))
              : r.original_no ? `على فاتورة ${r.original_no}` : ''),
            h('td', {}, r.doc_type === 'credit_note' ? h('span', { class: 'badge warn' }, 'إشعار دائن') : BK[r.bill_kind]),
            h('td', { class: 'num' }, h('b', {}, N(sgn(r) * r.net_amount))), h('td', { class: 'num' }, isOpen ? N(st ? st.paid : r.settled) : ''),
            h('td', { class: 'num' }, isOpen ? leftCell(r, st) : sup && r.doc_type === 'invoice' ? h('span', { class: 'badge', title: 'القيد على حساب الموردين للطرف نفسه' }, 'من حساب المورد') : ''),
            h('td', {}, badge(r.display_state), r.display_state === 'rejected' && r.reject_reason ? h('div', { class: 'help' }, r.reject_reason) : null));
        }) : h('tr', {}, h('td', { colspan: 10, class: 'empty' }, rows.length ? 'لا توجد نتائج' : 'لا توجد فواتير في هذه الفترة')))))));
  }
  load();
  const off = state.onCompaniesChange(() => { if (document.body.contains(el)) load(); else off(); });
}

// ---------------------------------------------------------------------
// المحرر: فاتورة جديدة/مسودة/عرض فاتورة، أو إشعار دائن
//   opts: { id?, doc_type?, company_id?, contract_id?, bill_kind?, original_id?, prefill? (من عرض سعر أو مسودة), saveWith?(p), onSaved?(id), onDone }
// ---------------------------------------------------------------------
export async function salesEditor(opts = {}) {
  let inv = null;
  if (opts.id) {
    const { data, error } = await acc.from('v_sales_invoices').select('*').eq('id', opts.id).single();
    if (error) { toast(error.message, 'bad'); return; }
    inv = data;
  }
  const docType = inv?.doc_type || opts.doc_type || 'invoice';
  const credit = docType === 'credit_note';
  const st = inv?.display_state || 'new';
  const editable = (!inv || ['draft', 'rejected'].includes(inv.state)) && state.can('accounting', 2);
  const title = (credit ? 'إشعار دائن' : 'فاتورة مبيعات') + (inv ? ' ' + inv.invoice_no : ' جديدة');
  const m = modal({ title, size: 'full' });
  const done = () => opts.onDone?.();

  // الحقول
  const companies = ids();
  const coSel = h('select', { class: 'input', disabled: !!inv || !editable },
    companies.map((id) => h('option', { value: id, selected: (inv?.company_id || opts.company_id) === id }, state.companyName(id))));
  const no = h('input', { class: 'input ltr', value: inv?.invoice_no || '', placeholder: 'رقم المنارة نفسه' });
  const date = h('input', { class: 'input', type: 'date', value: inv?.invoice_date || today() });
  const due = h('input', { class: 'input', type: 'date', value: inv?.due_date && inv?.state !== 'draft' ? inv.due_date : '', title: 'فارغ = حسب مدة سداد العميل' });
  const refSel = h('select', { class: 'input' });
  const kindSel = h('select', { class: 'input' });
  const origSel = h('select', { class: 'input' });
  const rec = h('input', { class: 'input', type: 'number', step: '0.01', placeholder: 'تلقائي', value: inv?.recovery ?? opts.prefill?.recovery ?? '' });
  const ret = h('input', { class: 'input', type: 'number', step: '0.01', placeholder: 'تلقائي', value: inv?.retention ?? opts.prefill?.retention ?? '' });
  const notes = h('input', { class: 'input', value: inv?.notes || opts.prefill?.notes || '' });
  const slot = { party: h('div'), project: h('div'), partyAcc: h('div'), vat: h('div') };
  const itemsBox = h('div');
  const prev = h('div');
  const err = h('p', { class: 'notice bad', style: { display: 'none', marginTop: '10px' } });
  let lk; let pk = {}; let contracts = []; let originals = []; let items = [];
  // ملاحظة 38: فاتورة تُخصم من حساب المورد نفسه (مدين الموردين) بدل حساب العملاء
  const supChk = h('input', { type: 'checkbox' }); let suppAccs = []; let setPartyAcc = () => {}; let setParty = () => {};

  const F = (label, input, o = {}) => h('div', { class: 'field' + (o.wide ? ' wide' : ''), style: o.hide ? { display: 'none' } : {} },
    h('label', {}, label, o.req ? h('span', { class: 'req' }, '*') : ''), input, o.help ? h('div', { class: 'help' }, o.help) : null);
  const fields = {};

  async function loadCompany() {
    const co = coSel.value;
    lk = await loadLookups(co);
    const [{ data: cs }, { data: os }] = await Promise.all([
      acc.from('contracts').select('*').eq('company_id', co).in('kind', ['customer', 'po']).order('contract_no'),
      credit ? acc.from('v_sales_invoices').select('*').eq('company_id', co).eq('doc_type', 'invoice').eq('display_state', 'approved').order('invoice_date', { ascending: false }).limit(1000) : { data: [] },
    ]);
    contracts = cs || []; originals = os || [];
    const A = (f) => lk.postable.filter((a) => f(a.row));
    const mkParty = (sup, keep) => {
      // مع «تُخصم من حساب المورد»: العملاء الذين هم موردون أيضًا فقط
      const list = sup ? lk.customers.filter((x) => x.row.is_supplier) : lk.customers;
      pk.party = picker({ options: list, listKey: sup ? 'si-party-sup' : 'si-party', value: keep && list.some((x) => x.id === keep) ? keep : null,
        placeholder: sup ? 'عميل ومورد' : 'العميل', onChange: () => { fillRefs(); refresh(); } });
      slot.party.replaceChildren(pk.party.el);
    };
    pk.party = { el: h('span') };
    pk.project = picker({ options: lk.projects, listKey: 'si-proj-' + co, value: inv?.project_id || opts.prefill?.project_id || null, placeholder: 'بدون مشروع', onChange: refresh });
    const partyAccs = A((r) => r.account_type === 'asset' && ['customer', 'any'].includes(r.party_kind) && r.vat_role === 'none');
    suppAccs = A((r) => r.account_type === 'liability' && ['supplier', 'any'].includes(r.party_kind) && r.vat_role === 'none');
    const curAcc = inv?.party_account_id || null;
    supChk.checked = !!curAcc && suppAccs.some((a) => a.id === curAcc);
    setPartyAcc = (sup, keep) => {
      const list = sup ? suppAccs : partyAccs;
      pk.partyAcc = picker({ options: list, listKey: (sup ? 'si-sacc-' : 'si-pacc-') + co, value: keep && list.some((a) => a.id === keep) ? keep : list[0]?.id || null, onChange: refresh });
      slot.partyAcc.replaceChildren(pk.partyAcc.el);
    };
    setPartyAcc(supChk.checked, curAcc);
    mkParty(supChk.checked, inv?.party_id || opts.prefill?.party_id || null);
    setParty = (sup) => mkParty(sup, pk.party.id);
    const vats = A((r) => r.vat_role === 'output');
    pk.vat = picker({ options: vats, listKey: 'si-vat-' + co, value: inv ? inv.vat_account_id : opts.prefill?.no_vat ? null : vats[0]?.id || null, placeholder: 'بدون ضريبة', onChange: refresh });
    lk.revenue = A((r) => r.account_type === 'revenue');
    Object.keys(slot).forEach((k) => slot[k].replaceChildren(pk[k].el));
    if (credit) {
      origSel.replaceChildren(h('option', { value: '' }, '— اختر الفاتورة —'), ...originals.map((o) => h('option', { value: o.id, selected: (inv?.original_id || opts.original_id) === o.id },
        `${o.invoice_no} — ${o.party_name} — ${fmt.date(o.invoice_date)} — ${fmt.num(o.net_amount)}`)));
    }
    fillRefs();
    items = (inv?.items?.length ? inv.items : opts.prefill?.items?.length ? opts.prefill.items : [{ description: '', qty: 1, price: '' }]).map((x) => ({ ...x }));
    if (!inv && opts.prefill) {
      // على عقد/أمر شراء: حساب إيراد العقد؛ وإلا أول حساب إيراد
      const cc = opts.contract_id ? contracts.find((x) => x.id === opts.contract_id) : null;
      const def = cc?.main_account_id || lk.revenue.find((x) => x.row.project_rule !== 'forbidden')?.id || lk.revenue[0]?.id;
      items.forEach((x) => { if (!x.account_id) x.account_id = def; });
    }
    if (!inv && opts.contract_id) refSel.value = opts.contract_id;
    if (!inv && opts.bill_kind) kindSel.value = opts.bill_kind;
    applyRef(true);
  }

  function fillRefs() {
    const party = pk.party?.id;
    const keep = refSel.value || inv?.contract_id || opts.contract_id || '';
    const list = contracts.filter((c) => (!party || c.party_id === party) && (c.status === 'active' || c.id === keep));
    refSel.replaceChildren(h('option', { value: '' }, 'بدون (فاتورة عادية)'),
      ...list.map((c) => h('option', { value: c.id, selected: c.id === keep }, `${REF[c.kind]} ${c.contract_no}${c.title ? ' — ' + c.title : ''}`)));
  }

  // المرجع يحدد العميل والمشروع والحسابات ونوع الفاتورة
  function applyRef(first) {
    const c = contracts.find((x) => x.id === refSel.value);
    if (c) {
      pk.party.set(c.party_id); pk.project.set(c.project_id); pk.partyAcc.set(c.party_account_id); pk.vat.set(c.vat_account_id);
      const kinds = [['progress', c.kind === 'po' ? 'فاتورة على أمر الشراء' : 'مستخلص أعمال']];
      if (Number(c.advance_amount) > 0 || c.advance_account_id) kinds.push(['advance', 'دفعة مقدمة']);
      if (c.retention_account_id) kinds.push(['release', 'فك محتجز']);
      const cur = kindSel.value || inv?.bill_kind;
      kindSel.replaceChildren(...kinds.map(([v, t]) => h('option', { value: v, selected: v === cur }, t)));
    } else {
      kindSel.replaceChildren(h('option', { value: 'normal' }, 'فاتورة'));
    }
    const locked = !!c || credit;
    [pk.project, pk.partyAcc, pk.vat].forEach((p) => { p.el.disabled = locked || !editable; });
    pk.party.el.disabled = credit || !editable;
    fields.kind.style.display = c ? '' : 'none';
    fields.rec.style.display = fields.ret.style.display = c && kindSel.value === 'progress' && c.kind !== 'po' ? '' : 'none';
    if (c && kindSel.value === 'progress') items.forEach((x) => { if (!x.account_id) x.account_id = c.main_account_id; });
    if (!first) refresh();
    drawItems();
  }

  function applyOriginal() {
    const o = originals.find((x) => x.id === origSel.value);
    if (!o) return;
    pk.party.set(o.party_id); pk.project.set(o.project_id); pk.partyAcc.set(o.party_account_id); pk.vat.set(o.vat_account_id);
    items.forEach((x) => { if (!x.account_id) x.account_id = o.items?.[0]?.account_id; });
    drawItems(); refresh();
  }

  // قاعدة المعدة لحساب الإيراد في السطر (ملاحظة 21)
  const eqRule = (x) => lk.accounts.find((a) => a.id === accId(x.account_id))?.row?.equipment_rule || 'optional';
  function drawItems() {
    const c = contracts.find((x) => x.id === refSel.value);
    const kind = c ? kindSel.value : 'normal';
    const showAcc = kind === 'progress' || kind === 'normal';
    const showEq = showAcc && items.some((x) => eqRule(x) !== 'forbidden');
    const total = items.reduce((s, x) => s + Math.round((Number(x.qty) || 0) * (Number(x.price) || 0) * 100) / 100, 0);
    const row = (x, i) => {
      const accPk = showAcc ? picker({ options: lk.revenue, listKey: 'si-rev-' + coSel.value, value: x.account_id || null, placeholder: 'حساب الإيراد',
        onChange: (o) => {
          const was = eqRule(x) === 'forbidden';
          x.account_id = o?.id || null;
          if (eqRule(x) === 'forbidden') x.equipment_id = null;
          if (was !== (eqRule(x) === 'forbidden')) drawItems();
          refresh();
        } }) : null;
      if (accPk) accPk.el.disabled = !editable;
      let eqCell = null;
      if (showEq) {
        const rule = eqRule(x);
        if (rule === 'forbidden') eqCell = h('td', { class: 'help', title: 'حساب الإيراد لا يقبل معدة' }, '—');
        else {
          const eqPk = picker({ options: lk.equipment, listKey: 'si-eq', value: x.equipment_id || null, placeholder: rule === 'required' ? 'المعدة (إجباري)' : 'بدون معدة',
            onChange: (o) => { x.equipment_id = o?.id || null; refresh(); } });
          eqPk.el.disabled = !editable;
          eqCell = h('td', { style: { minWidth: '200px' } }, eqPk.el);
        }
      }
      const inp = (k, o = {}) => {
        const e = h('input', { class: 'input' + (o.num ? '' : ''), type: o.num ? 'number' : 'text', step: '0.01', value: x[k] ?? '', disabled: !editable, placeholder: o.ph || '' });
        e.addEventListener('input', () => { x[k] = o.num ? e.value : e.value; sumCell.textContent = fmt.num(Math.round((Number(x.qty) || 0) * (Number(x.price) || 0) * 100) / 100); refresh(); drawTotal(); });
        return e;
      };
      const sumCell = h('td', { class: 'num' }, fmt.num(Math.round((Number(x.qty) || 0) * (Number(x.price) || 0) * 100) / 100));
      return h('tr', {},
        h('td', {}, inp('description', { ph: kind === 'advance' ? 'دفعة مقدمة' : kind === 'release' ? 'فك محتجز' : 'البيان' })),
        h('td', { style: { width: '90px' } }, inp('qty', { num: true })), h('td', { style: { width: '140px' } }, inp('price', { num: true })), sumCell,
        showAcc ? h('td', { style: { minWidth: '220px' } }, accPk.el) : null, eqCell,
        h('td', {}, editable && items.length > 1 ? h('button', { class: 'btn ghost', title: 'حذف السطر', onclick: () => { items.splice(i, 1); drawItems(); refresh(); } }, '×') : null));
    };
    const totalCell = h('b', {}, fmt.num(total));
    const drawTotal = () => { totalCell.textContent = fmt.num(items.reduce((s, x) => s + Math.round((Number(x.qty) || 0) * (Number(x.price) || 0) * 100) / 100, 0)); };
    itemsBox.replaceChildren(h('table', { class: 'grid report' },
      h('thead', {}, h('tr', {}, ['البيان', 'الكمية', 'السعر', 'الإجمالي', showAcc ? 'حساب الإيراد' : null, showEq ? 'المعدة' : null, ''].filter((x) => x !== null).map((x) => h('th', {}, x)))),
      h('tbody', {}, items.map(row)),
      h('tfoot', {}, h('tr', {}, h('td', { colspan: 3 }, kind === 'progress' && c?.kind !== 'po' ? 'قيمة الأعمال (قبل الاسترداد والمحتجز والضريبة)' : 'الإجمالي قبل الضريبة'),
        h('td', { class: 'num' }, totalCell), showAcc ? h('td') : null, showEq ? h('td') : null, h('td')))),
    editable && (kind === 'progress' || kind === 'normal') ? h('button', { class: 'btn ghost', style: { marginTop: '6px' }, onclick: () => { items.push({ description: '', qty: 1, price: '', account_id: items[items.length - 1]?.account_id }); drawItems(); } }, '＋ سطر') : '',
    showEq && editable ? h('div', { class: 'help', style: { marginTop: '4px' } }, 'المعدة داخلية: تظهر في تقرير المعدات وربحيتها ولا تظهر للعميل. للفاتورة على أكثر من معدة: سطر لكل معدة بمبلغها.') : '');
  }

  const payload = () => {
    const c = contracts.find((x) => x.id === refSel.value);
    return {
      id: inv?.id, company_id: coSel.value, doc_type: docType, invoice_no: no.value.trim(), invoice_date: date.value, due_date: due.value || null,
      party_id: pk.party.id, party_account_id: accId(pk.partyAcc.id), project_id: pk.project.id || null,
      contract_id: credit ? null : c?.id || null, bill_kind: credit ? 'normal' : c ? kindSel.value : 'normal', original_id: credit ? origSel.value || null : null,
      items: items.map((x) => ({ description: x.description || null, qty: Number(x.qty) || 1, price: Number(x.price) || 0, account_id: accId(x.account_id),
        equipment_id: c && kindSel.value !== 'progress' ? null : x.equipment_id || null })),
      recovery: rec.value === '' ? null : Number(rec.value), retention: ret.value === '' ? null : Number(ret.value),
      vat_account_id: accId(pk.vat.id), notes: notes.value,
    };
  };

  // فاتورة مرسلة أو معتمدة: الحسبة من القيم المحفوظة والقيد الفعلي (المعاينة من الخادم للمسودات فقط — كانت تُظهر رسالة خطأ هنا)
  async function showSaved() {
    let lines = [];
    try {
      if (inv.entry_id) {
        const { data } = await acc.from('v_lines').select('account_id, debit, credit, line_description, invoice_no, line_no').eq('entry_id', inv.entry_id).order('line_no');
        lines = (data || []).map((l) => ({ account_id: l.account_id, debit: l.debit, credit: l.credit, description: l.line_description, invoice_no: l.invoice_no }));
      } else if (inv.proposed_id) {
        const { data } = await acc.from('proposed_entries').select('lines').eq('id', inv.proposed_id).maybeSingle();
        lines = data?.lines || [];
      }
    } catch { /* للعرض فقط */ }
    drawCalc({ work: inv.work_amount, recovery: inv.recovery_amount, retention: inv.retention_amount, vat_base: inv.vat_base, vat: inv.vat_amount, net: inv.net_amount, lines, over: 0 }, null);
  }

  let pt;
  function refresh() {
    if (inv && !editable) { showSaved(); return; }
    clearTimeout(pt);
    pt = setTimeout(async () => {
      const p = payload();
      if (!p.items.some((x) => x.price > 0) || !p.party_id || !p.invoice_no) { prev.replaceChildren(h('div', { class: 'help', style: { marginTop: '10px' } }, 'اكتب رقم الفاتورة والعميل والمبالغ لتظهر الحسبة والقيد.')); return; }
      try {
        const r = await rpc('save_sales_invoice', { p, p_preview: true }, 'accounting');
        drawCalc(r.calc, r.due_date);
      } catch (e) { prev.replaceChildren(h('div', { class: 'notice bad', style: { marginTop: '10px' } }, e.message)); }
    }, 300);
  }

  function drawCalc(r, dueAuto) {
    const c = contracts.find((x) => x.id === refSel.value);
    const accName = (id) => lk.accounts.find((a) => a.id === id)?.label || '';
    const sum = (k) => r.lines.reduce((x, l) => x + Number(l[k] || 0), 0);
    const cmp = opts.prefill?.compare_net;
    prev.replaceChildren(
      cmp != null && !inv && Math.abs(Number(r.net) - cmp) > 0.005 ? h('div', { class: 'notice warn', style: { marginTop: '12px' } },
        `⚠ صافي الفاتورة هنا ${fmt.num(r.net)} مختلف عن صافي المسودة ${opts.prefill.compare_label || ''} (${fmt.num(cmp)}) — راجع البنود أو الاسترداد والمحتجز قبل الحفظ`) : '',
      Number(r.over) > 0 ? h('div', { class: 'notice warn', style: { marginTop: '12px' } },
        `⚠ هذه الفاتورة ستتجاوز قيمة أمر الشراء بمبلغ ${fmt.num(r.over)} — وسيُعلَّم الأمر «يحتاج إلى تعديل من العميل». عند وصول التعديل سجّله من صفحة العقود وأوامر الشراء.`) : '',
      h('div', { class: 'kpis', style: { marginTop: '12px' } },
        h('div', { class: 'kpi' }, h('small', {}, c && kindSel.value === 'progress' && c.kind !== 'po' ? 'قيمة الأعمال' : 'قبل الضريبة'), h('b', {}, fmt.num(r.work))),
        Number(r.recovery) || Number(r.retention) ? h('div', { class: 'kpi' }, h('small', {}, 'استرداد الدفعة / المحتجز'), h('b', {}, `${fmt.num(r.recovery)} / ${fmt.num(r.retention)}`)) : null,
        h('div', { class: 'kpi' }, h('small', {}, 'الخاضع / الضريبة'), h('b', {}, `${fmt.num(r.vat_base)} / ${fmt.num(r.vat)}`)),
        h('div', { class: 'kpi main' }, h('small', {}, credit ? 'الصافي المخصوم من العميل' : 'الصافي على العميل'), h('b', {}, fmt.num(r.net)),
          !credit && dueAuto ? h('span', {}, 'الاستحقاق ' + fmt.date(dueAuto)) : null)),
      h('div', { class: 'help', style: { margin: '6px 0' } }, inv?.state === 'approved' ? 'القيد:' : 'القيد الذي سيُنشأ بعد الاعتماد:'),
      h('table', { class: 'grid report' }, h('thead', {}, h('tr', {}, ['الحساب', 'مدين', 'دائن', 'بيان'].map((x) => h('th', {}, x)))),
        h('tbody', {}, r.lines.map((l) => h('tr', {}, h('td', {}, accName(l.account_id)), h('td', { class: 'num' }, Number(l.debit) ? N(l.debit) : ''),
          h('td', { class: 'num' }, Number(l.credit) ? N(l.credit) : ''), h('td', { class: 'help' }, l.description || (l.invoice_no ? 'فاتورة ' + l.invoice_no : ''))))),
        h('tfoot', {}, h('tr', {}, h('td', {}, 'الإجمالي'), h('td', { class: 'num' }, N(sum('debit'))), h('td', { class: 'num' }, N(sum('credit'))), h('td')))));
  }

  // الشكل
  const payBox = h('span', { class: 'help' }, inv?.settled != null ? `المسدد ${fmt.num(inv.settled)} — الباقي ${fmt.num(Number(inv.net_amount) - Number(inv.settled))}` : '');
  fields.kind = F('نوع الفاتورة', kindSel);
  fields.rec = F('استرداد الدفعة المقدمة', rec, { help: 'فارغ = حسب نسبة العقد' });
  fields.ret = F('المحتجز', ret, { help: 'فارغ = حسب نسبة العقد' });
  const status = inv ? h('div', { class: 'toolbar', style: { marginBottom: '10px' } }, badge(st),
    inv.entry_ref ? h('a', { href: 'javascript:void 0', onclick: () => openEntry(inv.entry_id, { onChange: () => { m.close(); done(); } }) }, 'القيد ' + inv.entry_ref) : null,
    inv.state === 'rejected' && inv.reject_reason ? h('span', { class: 'notice bad', style: { margin: 0, padding: '4px 10px' } }, 'سبب الرفض: ' + inv.reject_reason) : null,
    payBox) : null;
  m.body.append(status || '',
    h('div', { class: 'form-grid' },
      F('الشركة', coSel, { req: true }),
      credit ? F('الفاتورة الأصلية', origSel, { req: true, wide: true }) : F('العميل', slot.party, { req: true }),
      credit ? null : F('المرجع', refSel, { help: 'عقد أو أمر شراء من العميل — تُنقِص الفاتورة المتبقي منه بعد الاعتماد' }),
      credit ? null : fields.kind,
      F(credit ? 'رقم الإشعار (من المنارة)' : 'رقم الفاتورة (من المنارة)', no, { req: true }), F('التاريخ', date, { req: true }),
      credit ? null : F('تاريخ الاستحقاق', due, { help: 'فارغ = حسب مدة سداد العميل' }),
      F('المشروع', slot.project), F('حساب العميل', slot.partyAcc, { req: true }), F('حساب الضريبة', slot.vat, { help: 'فارغ = بدون ضريبة' }),
      credit ? null : F('الخصم من حساب المورد', h('label', { class: 'check' }, supChk, ' تُخصم من حساب المورد نفسه'), { wide: true,
        help: 'لطرف عميل ومورد معًا: القيد مدين حساب الموردين بصافي الفاتورة بدل حساب العملاء، فينقص المستحق له كأنه سداد، بلا قيد مقاصة. فاتورة عادية بلا عقد، وتبقى في سجل المبيعات والإقرار الضريبي.' }),
      fields.rec, fields.ret, F('ملاحظات', notes, { wide: true })),
    h('div', { class: 'section-title' }, credit ? 'المرتجع / الخصم' : 'البنود'), itemsBox, prev, err);
  [no, date, due, rec, ret].forEach((x) => { x.disabled = !editable; x.addEventListener('input', refresh); });
  notes.disabled = !editable; coSel.disabled = !!inv || !editable; refSel.disabled = !editable; kindSel.disabled = !editable; origSel.disabled = !!inv || !editable;
  supChk.disabled = !editable;
  supChk.addEventListener('change', () => {
    if (supChk.checked && refSel.value) { refSel.value = ''; applyRef(false); }
    setPartyAcc(supChk.checked, null);
    setParty(supChk.checked);
    refSel.disabled = supChk.checked || !editable;
    refresh();
  });
  coSel.addEventListener('change', loadCompany);
  refSel.addEventListener('change', () => applyRef(false));
  kindSel.addEventListener('change', () => applyRef(false));
  origSel.addEventListener('change', applyOriginal);
  await loadCompany();
  refSel.disabled = supChk.checked || !editable;
  if (credit && !inv && opts.original_id) applyOriginal();
  if (inv) refresh(); else setTimeout(() => (credit ? origSel : no).focus(), 0);

  // بعد الاعتماد: حالة السداد بالصافي، والربط بأمر شراء (ملاحظة 17)، وتسجيل تحصيل (ملاحظة 18)
  const isSupInv = !!inv && suppAccs.some((a) => a.id === inv.party_account_id);
  if (isSupInv && inv.display_state === 'approved') payBox.replaceChildren('خُصمت من حساب المورد — لا تحصيل عليها');
  const approvedInv = inv?.display_state === 'approved' && !credit && inv.entry_id && !isSupInv;
  let pay = null; let myLinks = [];
  if (approvedInv) {
    const [st, lm] = await Promise.all([paidStatus([inv.id]), linksByEntry([inv.company_id]).catch(() => new Map())]);
    pay = st?.get(inv.id) || null;
    myLinks = lm.get(inv.entry_id) || [];
    const strictLeft = Number(inv.net_amount) - Number(inv.settled || 0);
    payBox.replaceChildren(pay
      ? `المسدد ${fmt.num(pay.paid)} — الباقي ${fmt.num(pay.remaining)}` + (Math.abs(strictLeft - pay.remaining) > 0.005 ? ` (بالرقم فقط: الباقي ${fmt.num(strictLeft)})` : '')
      : payBox.textContent);
    payBox.title = 'بالصافي مثل كشف الحساب: أي تحصيل أو رصيد للعميل دون رقم فاتورة يُخصم من أقدم فواتيره';
    if (myLinks.length) {
      status.append(...myLinks.map((k) => h('span', { class: 'badge', title: 'رُبطت بعد الاعتماد — تُحتسب على ' + (REF[k.contract?.kind] || 'العقد') + ' في تقرير العقود' },
        'مربوطة بـ ' + linkText(k),
        state.can('accounting', 2) ? h('button', { class: 'btn ghost', style: { marginInlineStart: '6px', padding: '0 6px' }, onclick: async () => {
          const reason = await askReason('فك ربط الفاتورة ' + inv.invoice_no, { ok: 'فك الربط', note: 'القيد نفسه لن يتأثر — تخرج الفاتورة فقط من حسابات ' + (REF[k.contract?.kind] || 'العقد') });
          if (!reason) return;
          try { await rpc('unlink_contract_invoice', { p_id: k.id, p_reason: reason }, 'accounting'); toast('فُك الربط', 'ok'); m.close(); done(); salesEditor({ id: inv.id, onDone: opts.onDone }); } catch (e) { toast(e.message, 'bad'); }
        } }, '×') : null)));
    }
  }
  const reopen = () => { m.close(); done(); salesEditor({ id: inv.id, onDone: opts.onDone }); };

  // الأزرار
  const run = async (fn, ok) => { err.style.display = 'none'; try { const r = await fn(); if (ok) toast(ok, 'ok'); return r ?? true; } catch (e) { err.textContent = e.message; err.style.display = ''; return null; } };
  const save = async (submit) => {
    const r = await run(() => (opts.saveWith && !inv ? opts.saveWith(payload()) : rpc('save_sales_invoice', { p: payload(), p_preview: false }, 'accounting')));
    if (!r) return;
    if (opts.onSaved && !inv) { try { await opts.onSaved(r.id); } catch (e) { toast(e.message, 'bad'); } }
    if (submit) { if (!(await run(() => rpc('submit_sales_invoice', { p_id: r.id }, 'accounting'), 'أُرسلت للاعتماد — تجدها في القيود المقترحة'))) { inv = { ...(inv || {}), id: r.id, state: 'draft' }; done(); return; } }
    else toast('حُفظت مسودة', 'ok');
    m.close(); done();
  };
  const btns = [];
  if (editable) {
    btns.push(h('button', { class: 'btn primary', onclick: () => save(true) }, 'حفظ وإرسال للاعتماد'), h('button', { class: 'btn', onclick: () => save(false) }, 'حفظ مسودة'));
    if (inv) btns.push(h('button', { class: 'btn ghost', onclick: async () => {
      if (!(await confirmDialog(`حذف مسودة ${inv.invoice_no}؟`, { ok: 'حذف', danger: true }))) return;
      if (await run(() => rpc('discard_sales_invoice', { p_id: inv.id, p_reason: 'حذف مسودة' }, 'accounting'), 'حُذفت المسودة')) { m.close(); done(); }
    } }, 'حذف المسودة'));
  }
  if (inv?.state === 'submitted' && state.can('accounting', 2)) {
    btns.push(h('button', { class: 'btn', onclick: async () => { if (await run(() => rpc('withdraw_sales_invoice', { p_id: inv.id }, 'accounting'), 'سُحبت — عدّلها وأرسلها مرة أخرى')) { m.close(); done(); salesEditor({ id: inv.id, onDone: opts.onDone }); } } }, 'سحب للتعديل'));
    if (state.can('accounting', 4)) btns.push(h('button', { class: 'btn primary', onclick: async () => {
      if (await run(() => rpc('approve_proposed', { p_id: inv.proposed_id }, 'accounting'), 'اعتُمدت وأُنشئ القيد')) { m.close(); done(); }
    } }, 'اعتماد'));
  }
  if (inv?.display_state === 'approved' && !credit && state.can('accounting', 2)) {
    const left = pay ? pay.remaining : Number(inv.net_amount) - Number(inv.settled || 0);
    if (approvedInv && left > 0.005) btns.push(h('button', { class: 'btn primary', onclick: () => collectDialog({ inv, lk, left, onDone: reopen }) }, 'تسجيل تحصيل'));
    if (approvedInv && !inv.contract_id && !myLinks.length) btns.push(h('button', { class: 'btn', onclick: () => linkDialog({ inv, contracts, onDone: reopen }) }, 'ربط بأمر شراء'));
    btns.push(h('button', { class: 'btn', onclick: () => { m.close(); salesEditor({ doc_type: 'credit_note', company_id: inv.company_id, original_id: inv.id, onDone: opts.onDone }); } }, 'إشعار دائن على الفاتورة'));
  }
  if (inv?.display_state === 'approved' && inv.entry_id && ['normal', 'progress'].includes(inv.bill_kind) && state.can('accounting', 3)) {
    btns.push(h('button', { class: 'btn', title: 'المعدة لكل سطر والمشروع — دون تغيير المبالغ ودون إشعار دائن',
      onclick: () => distDialog({ inv, lk, onDone: reopen }) }, 'تعديل التوزيع'));
  }
  btns.push(h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
  m.foot.append(...btns);
}

// ---------------------------------------------------------------------
// تعديل التوزيع لفاتورة معتمدة (ملاحظة 21-ب): المعدة لكل سطر، والمشروع للفاتورة العادية
//   لا يتغير أي مبلغ أو حساب أو ضريبة — نسخة جديدة من القيد بالأبعاد الجديدة، مسجّلة في سجل النسخ
// ---------------------------------------------------------------------
async function distDialog({ inv, lk, onDone }) {
  const m = modal({ title: 'تعديل التوزيع — ' + (inv.doc_type === 'credit_note' ? 'الإشعار ' : 'الفاتورة ') + inv.invoice_no });
  const items = (inv.items || []).map((x) => ({ ...x }));
  const canProj = !inv.contract_id && inv.doc_type === 'invoice';
  const projPk = picker({ options: lk.projects, listKey: 'sd-proj-' + inv.company_id, value: inv.project_id || null, placeholder: 'بدون مشروع' });
  projPk.el.disabled = !canProj;
  const reason = h('input', { class: 'input', placeholder: 'مثال: الإيراد على المانليفت لا الكرين' });
  const err = h('p', { class: 'notice bad', style: { display: 'none', marginTop: '10px' } });
  const accRow = (id) => lk.accounts.find((a) => a.id === id)?.row;
  const rows = items.map((x, i) => {
    const a = accRow(x.account_id); const rule = a?.equipment_rule || 'optional';
    let cell;
    if (rule === 'forbidden') cell = h('span', { class: 'help' }, 'الحساب لا يقبل معدة');
    else {
      const pk = picker({ options: lk.equipment, listKey: 'sd-eq', value: x.equipment_id || null, placeholder: rule === 'required' ? 'المعدة (إجباري)' : 'بدون معدة',
        onChange: (o) => { x.equipment_id = o?.id || null; } });
      cell = pk.el;
    }
    return h('tr', {}, h('td', {}, String(i + 1)), h('td', {}, x.description || ''), h('td', { class: 'num' }, N(Math.round((Number(x.qty) || 1) * (Number(x.price) || 0) * 100) / 100)),
      h('td', {}, a ? a.code + ' — ' + a.name : ''), h('td', { style: { minWidth: '220px' } }, cell));
  });
  m.body.append(
    h('p', { class: 'notice', style: { marginBottom: '12px' } }, 'يتغير التوزيع فقط (المعدة والمشروع)، وتبقى المبالغ والحسابات والضريبة والعميل كما هي دون حاجة إلى إشعار دائن. يُسجَّل التعديل نسخةً جديدة من القيد في سجل النسخ، ولا يُتاح في الفترة المقفلة.'),
    h('div', { class: 'field' }, h('label', {}, 'المشروع'), projPk.el,
      h('div', { class: 'help' }, canProj ? 'على سطر العميل وأسطر الإيراد' : 'مشروع فاتورة العقد أو أمر الشراء أو الإشعار الدائن ثابت')),
    h('div', { class: 'table-wrap', style: { marginTop: '10px' } }, h('table', { class: 'grid report' },
      h('thead', {}, h('tr', {}, ['م', 'البيان', 'المبلغ', 'حساب الإيراد', 'المعدة'].map((t) => h('th', {}, t)))), h('tbody', {}, rows))),
    h('div', { class: 'field', style: { marginTop: '10px' } }, h('label', {}, 'سبب التعديل', h('span', { class: 'req' }, '*')), reason), err);
  const go = h('button', { class: 'btn primary', onclick: async () => {
    err.style.display = 'none'; go.disabled = true;
    try {
      await rpc('set_sales_dims', { p_id: inv.id, p_project: canProj ? projPk.id || null : inv.project_id || null,
        p_items: items.map((x) => ({ equipment_id: x.equipment_id || null })), p_reason: reason.value.trim() }, 'accounting');
      toast('عُدِّل التوزيع', 'ok'); m.close(); onDone?.();
    } catch (e) { err.textContent = e.message; err.style.display = ''; } finally { go.disabled = false; }
  } }, 'حفظ التوزيع');
  m.foot.append(go, h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
}

// ---------------------------------------------------------------------
// ربط فاتورة معتمدة بأمر شراء/عقد للعميل (ملاحظة 17) — قد يصل أمر الشراء بعد الفاتورة
//   يضيف سطرًا في contract_links فقط (الربط نفسه الموجود في شاشة العقود). لا يتغير القيد ولا حساب العميل، ويمكن فك الربط.
// ---------------------------------------------------------------------
async function linkDialog({ inv, contracts, onDone }) {
  const list = contracts.filter((c) => c.status === 'active' && c.party_id === inv.party_id && c.party_account_id === inv.party_account_id)
    .sort((a, b) => (a.kind === 'po' ? 0 : 1) - (b.kind === 'po' ? 0 : 1) || String(a.contract_no).localeCompare(String(b.contract_no)));
  const m = modal({ title: 'ربط الفاتورة ' + inv.invoice_no + ' بأمر شراء', size: 'narrow' });
  if (!list.length) {
    m.body.append(h('p', { class: 'notice warn' }, 'لا يوجد أمر شراء أو عقد ساري للعميل نفسه وعلى حساب العميل نفسه. سجّل أمر الشراء أولًا من صفحة «العقود وأوامر الشراء» ثم عُد لربط الفاتورة.'));
    m.foot.append(h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
    return;
  }
  let cs = new Map();
  try { cs = new Map(((await rpc('contract_status', { p_companies: [inv.company_id] }, 'accounting')) || []).map((x) => [x.contract_id, x])); } catch { /* المتبقي للعرض فقط */ }
  const sel = h('select', { class: 'input' }, list.map((c) => h('option', { value: c.id }, `${REF[c.kind]} ${c.contract_no}${c.title ? ' — ' + c.title : ''}`)));
  const notes = h('input', { class: 'input', placeholder: 'اختياري' });
  const info = h('div');
  const err = h('p', { class: 'notice bad', style: { display: 'none', marginTop: '10px' } });
  const W = Number(inv.work_amount) || 0;
  const showInfo = () => {
    const s = cs.get(sel.value);
    if (!s) { info.replaceChildren(); return; }
    const after = Number(s.work_done) + W; const over = after - Number(s.current_value);
    info.replaceChildren(h('div', { class: 'help', style: { marginTop: '6px' } },
      `قيمة ${REF[s.kind] || 'العقد'} ${fmt.num(s.current_value)} — المنفّذ قبل الربط ${fmt.num(s.work_done)} — بعد الربط ${fmt.num(after)}`),
    over > 0.005 ? h('div', { class: 'notice warn', style: { marginTop: '6px' } }, `⚠ ستتجاوز الفاتورة قيمة ${REF[s.kind] || 'العقد'} بمبلغ ${fmt.num(over)}`) : null);
  };
  sel.addEventListener('change', showInfo);
  m.body.append(
    h('p', { class: 'notice', style: { marginBottom: '12px' } }, 'الربط يحتسب الفاتورة على أمر الشراء في تقرير العقود (المنفّذ والمتبقي منه). لا يتغير القيد ولا حساب العميل، ويمكن فك الربط لاحقًا.'),
    h('div', { class: 'field' }, h('label', {}, 'أمر الشراء / العقد', h('span', { class: 'req' }, '*')), sel, info),
    h('div', { class: 'help', style: { margin: '10px 0' } }, `الفاتورة: قبل الضريبة ${fmt.num(inv.work_amount)} — الضريبة ${fmt.num(inv.vat_amount)} — الصافي ${fmt.num(inv.net_amount)}`),
    h('div', { class: 'field' }, h('label', {}, 'ملاحظات'), notes), err);
  showInfo();
  const go = h('button', { class: 'btn primary', onclick: async () => {
    err.style.display = 'none'; go.disabled = true;
    try {
      await rpc('link_contract_invoice', { p_contract: sel.value, p_entry: inv.entry_id, p_invoice_no: inv.invoice_no, p_work: W, p_vat: Number(inv.vat_amount) || 0,
        p_retention: Number(inv.retention_amount) || 0, p_recovery: Number(inv.recovery_amount) || 0,
        p_notes: notes.value.trim() || 'ربط من شاشة فواتير المبيعات', p_kind: 'progress' }, 'accounting');
      toast('رُبطت الفاتورة بـ ' + sel.selectedOptions[0].textContent, 'ok');
      m.close(); onDone?.();
    } catch (e) { err.textContent = e.message; err.style.display = ''; } finally { go.disabled = false; }
  } }, 'ربط');
  m.foot.append(go, h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
}

// ---------------------------------------------------------------------
// تسجيل تحصيل على فاتورة (ملاحظة 18): قيد جديد — مدين البنك/الصندوق، دائن حساب العميل برقم الفاتورة
//   قبل الحفظ: تنبيه إذا وُجد تحصيل بالمبلغ نفسه للعميل نفسه قريب من التاريخ، أو تحصيلات سابقة على الفاتورة نفسها
// ---------------------------------------------------------------------
async function collectDialog({ inv, lk, left, onDone }) {
  const m = modal({ title: 'تسجيل تحصيل — فاتورة ' + inv.invoice_no });
  const cash = lk.postable.filter((a) => a.row.is_cash_account);
  const partyAcc = lk.byId('accounts', inv.party_account_id)?.row;
  const date = h('input', { class: 'input', type: 'date', value: today() });
  const amount = h('input', { class: 'input num', inputmode: 'decimal', dir: 'ltr', value: String(Math.round(left * 100) / 100) });
  const accP = picker({ options: cash, listKey: 'si-cash-' + inv.company_id, value: null, placeholder: 'البنك أو الصندوق', meta: lk.balText, onOpen: lk.loadBalances });
  const desc = h('input', { class: 'input', value: `تحصيل فاتورة ${inv.invoice_no} — ${inv.party_name}` });
  const pageSel = h('select', { class: 'input' });
  const warnBox = h('div');
  const confirmChk = h('input', { type: 'checkbox' });
  const confirmRow = h('label', { class: 'check', style: { display: 'none', marginTop: '8px' } }, confirmChk, 'راجعتُ — هذا تحصيل جديد غير مسجّل من قبل');
  const err = h('p', { class: 'notice bad', style: { display: 'none', marginTop: '10px' } });
  const F = (label, input, req) => h('div', { class: 'field' }, h('label', {}, label, req ? h('span', { class: 'req' }, '*') : ''), input);
  const amt = () => Math.round((Number(String(amount.value).replace(/,/g, '')) || 0) * 100) / 100;

  // الصفحة: صفحة جديدة (الافتراضي) أو آخر صفحة في سنة التاريخ
  let pages = [];
  const fillPages = async () => {
    const yr = Number(String(date.value).slice(0, 4)) || new Date().getFullYear();
    const { data } = await acc.from('batches').select('id, batch_no, fiscal_year').eq('company_id', inv.company_id).eq('fiscal_year', yr).order('batch_no', { ascending: false }).limit(1);
    pages = data || [];
    const keep = pageSel.value;
    pageSel.replaceChildren(h('option', { value: '' }, 'صفحة قيود جديدة'),
      ...pages.map((b) => h('option', { value: b.id, selected: b.id === keep }, `إضافة لآخر صفحة (صفحة ${b.batch_no} — ${b.fiscal_year})`)));
  };

  // تنبيه التكرار
  let warnings = [];
  let wt = null;
  const checkDup = () => { clearTimeout(wt); wt = setTimeout(runDup, 250); };
  async function runDup() {
    const a = amt(); const d = date.value;
    if (!d) return;
    const from = new Date(d); from.setDate(from.getDate() - 45);
    const lo = [inv.invoice_date, from.toISOString().slice(0, 10)].sort()[0];
    const { data } = await acc.from('v_lines').select('entry_id, fiscal_year, entry_no, entry_date, credit, invoice_no, entry_description')
      .eq('company_id', inv.company_id).eq('party_id', inv.party_id).eq('account_id', inv.party_account_id).eq('entry_status', 'active')
      .gt('credit', 0).gte('entry_date', lo).order('entry_date', { ascending: false }).limit(500);
    const k = invKey(inv.invoice_no);
    const days = (x) => Math.abs((new Date(x) - new Date(d)) / 86400000);
    const rows = (data || []).filter((l) => l.entry_id !== inv.entry_id);
    const same = rows.filter((l) => a > 0 && Math.abs(Number(l.credit) - a) < 0.005 && days(l.entry_date) <= 45);
    const onInv = rows.filter((l) => invKey(l.invoice_no) === k && !same.includes(l));
    const ref = (l) => `القيد ${l.fiscal_year}-${l.entry_no} بتاريخ ${fmt.date(l.entry_date)} بمبلغ ${fmt.num(l.credit)}${l.invoice_no ? ' (فاتورة ' + l.invoice_no + ')' : ' (دون رقم فاتورة)'}`;
    warnings = [...same.map((l) => 'يوجد تحصيل بالمبلغ نفسه للعميل نفسه: ' + ref(l)), ...onInv.map((l) => 'تحصيل سابق على الفاتورة نفسها: ' + ref(l))];
    warnBox.replaceChildren(warnings.length ? h('div', { class: 'notice warn', style: { marginTop: '10px' } },
      h('b', {}, 'تأكد أن هذا التحصيل غير مسجّل من قبل:'), h('ul', { style: { margin: '6px 0 0', paddingInlineStart: '20px' } }, warnings.map((w) => h('li', {}, w)))) : '');
    confirmRow.style.display = warnings.length ? '' : 'none';
    if (!warnings.length) confirmChk.checked = false;
  }
  [amount, date].forEach((x) => x.addEventListener('input', checkDup));
  date.addEventListener('change', () => { fillPages(); checkDup(); });

  m.body.append(
    h('div', { class: 'help', style: { marginBottom: '10px' } }, `${inv.party_name} — الفاتورة ${fmt.num(inv.net_amount)} — الباقي ${fmt.num(left)}`),
    h('div', { class: 'form-grid' }, F('التاريخ', date, true), F('المبلغ', amount, true), F('حساب التحصيل', accP.el, true), F('يُسجَّل في', pageSel),
      h('div', { class: 'field wide' }, h('label', {}, 'البيان', h('span', { class: 'req' }, '*')), desc)),
    h('p', { class: 'help', style: { marginTop: '8px' } }, `القيد: مدين البنك/الصندوق — دائن ${partyAcc ? partyAcc.code + ' ' + partyAcc.name : 'حساب العميل'} للعميل برقم الفاتورة ${inv.invoice_no}.`),
    warnBox, confirmRow, err);
  await fillPages(); runDup();

  const save = h('button', { class: 'btn primary', onclick: async () => {
    err.style.display = 'none';
    const a = amt();
    const fail = (t) => { err.textContent = t; err.style.display = ''; };
    if (!date.value) return fail('التاريخ مطلوب');
    if (!(a > 0)) return fail('المبلغ مطلوب');
    if (!accP.id) return fail('اختر البنك أو الصندوق');
    if (!desc.value.trim()) return fail('البيان مطلوب');
    await runDup();
    if (warnings.length && !confirmChk.checked) return fail('يوجد تحصيل مشابه مسجّل من قبل — راجع التنبيه وعلّم «راجعتُ» إذا كان هذا تحصيلًا جديدًا فعلًا');
    const cashRow = lk.byId('accounts', accP.id)?.row;
    const ref = { invoice_no: inv.invoice_no, invoice_date: inv.invoice_date };
    const entry = { entry_date: date.value, description: desc.value.trim(), entry_type: 'regular', lines: [
      { account_id: accP.id, debit: a, credit: 0, ...ref, party_id: cashRow?.party_rule === 'forbidden' ? null : inv.party_id },
      { account_id: inv.party_account_id, debit: 0, credit: a, ...ref, party_id: inv.party_id,
        project_id: inv.project_id && partyAcc?.project_rule !== 'forbidden' ? inv.project_id : null },
    ] };
    save.disabled = true;
    try {
      const r = pageSel.value
        ? await rpc('post_batch_append', { p_batch: pageSel.value, p_entries: [entry] }, 'accounting')
        : await rpc('post_batch', { p_company: inv.company_id, p_entries: [entry] }, 'accounting');
      toast(`سُجّل التحصيل: القيد ${r.fiscal_year || String(date.value).slice(0, 4)}-${r.entries[0].entry_no} في صفحة ${r.batch_no}`, 'ok');
      m.close(); onDone?.();
    } catch (e) { fail(e.message); } finally { save.disabled = false; }
  } }, 'تسجيل التحصيل');
  m.foot.append(save, h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
}
