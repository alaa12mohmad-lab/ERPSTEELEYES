// الصندوق المجمع: نقد مشترك تموّله الشركات، منه عهد الموظفين ومصروفات مباشرة، ويُصفّى على الشركات بمراجعة المدير العام.
//   الشاشات: الرئيسية (الأرصدة وحصص الشركات وحركة النقد والعهد والتصفيات)، عهدة الموظف (تسجيل المصاريف والصرف)،
//   التصفيات، الجرد، وعهدتي (لصاحب العهدة). كل القواعد في قاعدة البيانات (048) — الواجهة تعرض وتطلب فقط.
import { acc, rpc, sb } from '../../shared/sb.js';
import { h, fmt, modal, toast, confirmDialog, askReason, store } from '../../shared/ui.js';
import { state } from '../../shared/state.js';
import { combo } from '../../shared/combo.js';
import { printHeader, printFooter, refreshCompanies } from '../../shared/branding.js';
import { amountInWords } from '../accounting/print.js';
import { openEntry } from '../accounting/register.js';
import { exportAoa } from '../accounting/reports.js';

export const KINDS = { expense: 'مصروف', advance: 'سلفة موظف', supplier_payment: 'سداد لمورد', cash_salary: 'راتب نقدي', other: 'أخرى', shortage: 'عجز جرد', surplus: 'زيادة جرد' };
const ENTRY_KINDS = ['expense', 'advance', 'supplier_payment', 'cash_salary', 'other'];
export const DOCS = { tax: 'فاتورة ضريبية', simplified: 'فاتورة مبسطة', receipt: 'إيصال دفع', none: 'بدون مستند' };
const EXP = { recorded: ['بانتظار التصفية', 'warn'], in_settlement: ['في تصفية', 'warn'], posted: ['مرحَّل', 'ok'], rejected: ['مرفوض — على صاحب العهدة', 'bad'], active: ['', ''] };
const SETS = { draft: ['مسودة', ''], pending: ['بانتظار المدير العام', 'warn'], returned: ['أُعيدت إلى المحاسب', 'bad'], posted: ['مرحَّلة', 'ok'] };
export const COUNTS = { draft: ['مسودة', ''], pending: ['بانتظار اعتماد المدير العام', 'warn'], returned: ['أُعيد للتعديل', 'bad'], approved: ['معتمد', 'ok'] };
const DENOMS = [500, 200, 100, 50, 20, 10, 5, 1];

const num = (v) => fmt.num(v);
// يعزل الأرقام المركبة (1015-002، 2027-01-01، 2027-4) داخل النص العربي حتى لا ينقلب ترتيبها
export const bd = (v) => String(v ?? '').replace(/\d[\dA-Za-z]*(?:[-\/.:,][\dA-Za-z]+)+/g, (m) => '\u2066' + m + '\u2069');
const today = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
const put = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
const run = async (fn, ok) => { try { const r = await fn(); if (ok) toast(ok, 'ok'); return r ?? true; } catch (e) { toast(e.message, 'bad'); return null; } };
const badge = (map, s) => h('span', { class: 'badge ' + (map[s]?.[1] || '') }, map[s]?.[0] || s);
const F = (label, input, o = {}) => h('div', { class: 'field' + (o.wide ? ' wide' : '') },
  h('label', {}, label, o.req ? h('span', { class: 'req' }, '*') : ''), input, o.help ? h('div', { class: 'help' }, o.help) : null);
const sel = (options, value, attrs = {}) => h('select', { class: 'input', ...attrs }, options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, t)));
const dateIn = (v) => h('input', { class: 'input', type: 'date', value: v || today(), style: { width: 'auto' } });
const moneyIn = (v, attrs = {}) => h('input', { class: 'input num', type: 'number', step: '0.01', min: '0', value: v ?? '', ...attrs });
const R = (fn, args) => rpc(fn, args, 'accounting');
const opt = (x, code, name) => ({ id: x.id, code: code || '', name, label: code ? `${code} — ${name}` : name, row: x });

function grid(head, rows, { empty = 'لا توجد بيانات', foot = null, cls = '' } = {}) {
  const tbl = h('table', { class: 'grid report pr-cards ' + cls },
    h('thead', {}, h('tr', {}, head.map((x) => (x instanceof Node ? x : h('th', {}, x))))),
    h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: head.length, class: 'empty' }, empty))),
    foot ? h('tfoot', {}, foot) : null);
  tbl.querySelectorAll('tbody tr').forEach((tr) => [...tr.children].forEach((td, i) => { if (!td.classList.contains('empty')) td.dataset.label = (head[i] instanceof Node ? head[i].textContent : head[i]) || ''; }));
  return h('div', { class: 'table-wrap' }, tbl);
}

// ---------------------------------------------------------------------
// الصندوق الحالي وبيانات النماذج
// ---------------------------------------------------------------------
let POOLS = null;
export async function poolList(force = false) { if (!POOLS || force) POOLS = await R('pool_list', {}); return POOLS; }
export function currentPool(list) { const s = store.get('erp-pool', null); return list.find((p) => p.id === s) || list[0] || null; }
const FD = new Map();
async function formData(pool, force = false) {
  if (!force && FD.has(pool)) return FD.get(pool);
  const d = await R('pool_form_data', { p_pool: pool });
  d.coName = (id) => d.members.find((m) => m.company_id === id)?.company || state.companyName(id) || '';
  d.empOpts = d.employees.map((e) => opt(e, e.no, `${e.name} — ${d.coName(e.company_id)}`));
  d.projOpts = (company) => d.projects.filter((p) => !company || (p.companies || []).includes(company)).map((p) => opt(p, p.code, p.name));
  d.supOpts = d.suppliers.map((s) => opt(s, s.code, s.name));
  d.accOpts = (company, filter = () => true) => d.accounts.filter((a) => a.company_id === company && !a.cash && filter(a)).map((a) => opt(a, a.code, a.name));
  d.ccOpts = (company) => d.cost_centers.filter((c) => !c.company_id || c.company_id === company).map((c) => opt(c, c.code, c.name));
  d.eqOpts = () => d.equipment.map((q) => opt(q, q.code, q.name));
  FD.set(pool, d);
  return d;
}

// ---------------------------------------------------------------------
// الطباعة (ورقة A4 طولية أو نصف ورقة للسند) — بتوقيعات حسب المستند
// ---------------------------------------------------------------------
async function printDoc(body, { title, period = '', companies = null, signs = [], half = false, copies = 1, docTitle = '' }) {
  document.getElementById('print-area')?.remove();
  document.getElementById('print-page')?.remove();
  await refreshCompanies();
  const one = () => h('div', { class: 'pl-print' + (half ? ' half' : '') },
    printHeader(companies || state.companies().map((c) => c.id), title, period),
    body.cloneNode(true),
    signs.length ? h('div', { class: 'pv-sign rp-sign', style: { gridTemplateColumns: `repeat(${signs.length}, 1fr)` } }, signs.map((t) => h('div', {}, h('div', { class: 'pv-sl' }, t), h('div', { class: 'pv-line' })))) : null,
    h('div', { class: 'pv-foot' }, printFooter(state.profile?.full_name, fmt.datetime)));
  const area = h('div', { id: 'print-area', class: 'rp' });
  for (let i = 0; i < copies; i++) { if (i) area.append(h('div', { class: 'pl-cut' }, '✂ — — — — — — — — — — — — — — — — — — — — — — — —')); area.append(one()); }
  area.querySelectorAll('button, .no-print').forEach((x) => x.remove());
  const page = h('style', { id: 'print-page' }, '@media print { @page { size: A4 portrait; margin: 10mm; } }');
  document.head.append(page);
  document.body.append(area);
  const oldTitle = document.title;
  if (docTitle) document.title = docTitle.replace(/[\\/:*?"<>|]/g, '-');
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); area.remove(); page.remove(); document.title = oldTitle; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 60);
}

// ---------------------------------------------------------------------
// الرئيسية
// ---------------------------------------------------------------------
export async function renderPool(el) {
  put(el, h('div', { class: 'empty' }, 'جارٍ التحميل…'));
  let list;
  try { list = await poolList(true); } catch (e) { return put(el, h('div', { class: 'notice bad' }, e.message)); }
  if (!list.length) return renderSetup(el);
  const P = currentPool(list);
  let fd;
  try { fd = await formData(P.id, true); } catch (e) { return put(el, h('div', { class: 'notice bad' }, e.message)); }
  const asOf = dateIn(today());
  const from = dateIn(today().slice(0, 8) + '01'); const to = dateIn(today());
  const out = h('div');
  const pick = list.length > 1 ? sel(list.map((p) => [p.id, p.name]), P.id, { style: { width: 'auto' }, onchange: (e) => { store.set('erp-pool', e.target.value); renderPool(el); } }) : h('b', {}, P.name);
  const M = fd.manage;
  const act = (label, fn, cls = '') => h('button', { class: 'btn ' + cls, onclick: fn }, label);
  const refresh = () => draw();
  put(el,
    h('div', { class: 'card', style: { marginBottom: '12px' } }, h('div', { class: 'toolbar' },
      pick, h('span', { class: 'help' }, 'بدأ ' + fmt.date(P.opened_date)), h('div', { class: 'grow' }),
      h('label', { class: 'help' }, 'في تاريخ'), asOf,
      M ? [act('تمويل من شركة', () => fundDialog(P.id, fd, 'funding', null, null, refresh)),
           act('صرف عهدة', () => custodyScreen(P.id, fd, {}, refresh), 'primary'),
           act('مصروف مباشر', () => expenseDialog(P.id, fd, null, refresh)),
           act('تصفية جديدة', () => newSettlement(P.id, refresh)),
           act('جرد', () => countDialog({ scope: 'pool', pool: P.id, fd }, refresh)),
           act('ردّ إلى شركة', () => fundDialog(P.id, fd, 'return', null, null, refresh))] : null)),
    out);
  asOf.onchange = refresh;
  async function draw() {
    put(out, h('div', { class: 'empty' }, 'جارٍ التحميل…'));
    let ov, cus, sets;
    try {
      [ov, cus, sets] = await Promise.all([R('pool_overview', { p_pool: P.id, p_as_of: asOf.value || null }),
        R('pool_custody_list', { p_pool: P.id, p_state: 'open' }), R('pool_settlement_list', { p_pool: P.id })]);
    } catch (e) { return put(out, h('div', { class: 'notice bad' }, e.message)); }
    const stmt = h('div');
    const loadStmt = async () => {
      put(stmt, h('div', { class: 'empty' }, 'جارٍ التحميل…'));
      try { const rows = await R('pool_cash_statement', { p_pool: P.id, p_from: from.value, p_to: to.value }); put(stmt, cashTable(rows, P, fd, refresh)); stmt.rows = rows; }
      catch (e) { put(stmt, h('div', { class: 'notice bad' }, e.message)); }
    };
    from.onchange = loadStmt; to.onchange = loadStmt;
    const pend = ov.pending || {};
    put(out,
      h('div', { class: 'pl-kpis' },
        kpi('نقد في الصندوق', ov.cash), kpi('عهد لدى الموظفين', ov.custodies), kpi('مصروفات بانتظار التصفية', ov.unsettled),
        kpi('إجمالي الصندوق', ov.total, ov.balanced ? 'ok' : 'bad')),
      h('div', { class: 'pl-eq ' + (ov.balanced ? 'ok' : 'bad') },
        ov.balanced ? '✓ مطابق لدفاتر الشركات: ' : '⚠ غير مطابق — راجع المحاسب: ',
        bd((ov.members || []).map((m) => `${m.company} ${num(m.gl)}`).join(' + ')), ` = ${bd(num(ov.gl_total))}`,
        ov.last_count ? h('span', { class: 'help' }, bd(` — آخر جرد ${fmt.date(ov.last_count.date)}: ${Number(ov.last_count.difference) ? 'فرق ' + num(ov.last_count.difference) : 'بدون فرق'} (${COUNTS[ov.last_count.state]?.[0] || ''})`)) : h('span', { class: 'help' }, ' — لم يُجرد بعد')),
      [pend.rejected ? h('div', { class: 'notice bad' }, `${pend.rejected} مصروف مرفوض من المدير العام — يبقى على صاحب العهدة حتى يصحح أو يرد`) : null,
       pend.returned ? h('div', { class: 'notice bad' }, `${pend.returned} تصفية أعادها المدير العام بملاحظة`) : null,
       pend.counts ? h('div', { class: 'notice warn' }, `${pend.counts} جرد بانتظار اعتماد المدير العام`) : null],
      h('div', { class: 'section-title' }, 'حصص الشركات'),
      h('div', { class: 'pl-shares' }, (ov.members || []).map((m) => h('div', { class: 'card pl-share' },
        h('b', {}, m.company),
        h('div', { class: 'help' }, `مولت ${num(m.funded)}${Number(m.returned) ? ' · رُدّ لها ' + num(m.returned) : ''} · تحمّلت ${num(m.settled)}`),
        h('div', { class: 'pl-big' }, num(m.share)),
        Math.abs(Number(m.share) - Number(m.gl)) > 0.004 ? h('div', { class: 'notice bad' }, 'في الدفاتر ' + num(m.gl)) : null,
        h('div', { class: 'pl-bar' }, h('i', { style: { width: Math.max(0, Math.min(100, (Number(m.share) / Math.max(Number(m.funded) - Number(m.returned), 1)) * 100)) + '%' } })),
        h('button', { class: 'btn sm ghost', onclick: () => shareReport(P.id, m.company_id, asOf.value || today()) }, 'حصة الشركة في تاريخ')))),
      h('div', { class: 'section-title' }, 'حركة النقد', h('span', { class: 'help' }, ' — مثل كشف أي صندوق، ويُطابق بالجرد')),
      h('div', { class: 'card' }, h('div', { class: 'toolbar' }, h('label', { class: 'help' }, 'من'), from, h('label', { class: 'help' }, 'إلى'), to,
        h('div', { class: 'grow' }),
        h('button', { class: 'btn', onclick: () => stmt.rows && exportAoa('حركة نقد الصندوق المجمع', [['التاريخ', 'البيان', 'التفاصيل', 'الشركة', 'داخل', 'خارج', 'الرصيد'],
          ...stmt.rows.map((r) => [fmt.date(r.line_date), r.description, r.detail, r.company, r.cash_in ?? '', r.cash_out ?? '', r.balance])]) }, 'تصدير Excel'),
        h('button', { class: 'btn', onclick: () => printPool(P, fd, ov, stmt.rows || [], cus, sets, from.value, to.value) }, 'طباعة الكشف')), stmt),
      h('div', { class: 'section-title' }, 'العهد المفتوحة'),
      h('div', { class: 'card' }, custodyTable(cus, P, fd, refresh)),
      h('div', { class: 'section-title' }, 'التصفيات'),
      h('div', { class: 'card' }, settlementTable(sets.slice(0, 12), fd, refresh)));
    loadStmt();
  }
  draw();
}

const kpi = (label, v, cls = '') => h('div', { class: 'pl-kpi ' + cls }, h('small', {}, label), h('b', {}, num(v)));

function cashTable(rows, P, fd, refresh) {
  const KIND = { funding: 'تمويل', topup: 'تغذية', return: 'ردّ', voucher_issue: 'صرف عهدة', voucher_opening: 'رصيد افتتاحي', voucher_return: 'ردّ عهدة' };
  const kindOf = (k) => KIND[k] || (k.startsWith('expense_') ? KINDS[k.slice(8)] || 'مصروف' : '');
  const tr = rows.map((r) => h('tr', { class: r.kind === 'opening' ? 'group' : 'clickable', onclick: () => r.link_kind && openCashLine(r, P, fd, refresh) },
    h('td', {}, fmt.date(r.line_date)), h('td', {}, r.kind === 'opening' ? '' : h('span', { class: 'badge' }, kindOf(r.kind))),
    h('td', { class: 'wrap' }, bd(r.description), r.ref ? h('span', { class: 'help' }, ' — ' + bd(r.ref)) : null), h('td', { class: 'wrap help' }, bd(r.detail)), h('td', {}, r.company || ''),
    h('td', { class: 'num' }, r.cash_in ? num(r.cash_in) : ''), h('td', { class: 'num' }, r.cash_out ? num(r.cash_out) : ''), h('td', { class: 'num' }, h('b', {}, num(r.balance)))));
  return grid(['التاريخ', 'النوع', 'البيان', 'التفاصيل', 'الشركة', 'داخل', 'خارج', 'الرصيد'], tr, { empty: 'لا حركات في الفترة' });
}

async function openCashLine(r, P, fd, refresh) {
  if (r.link_kind === 'voucher') return voucherView(r.link_id, fd, refresh);
  if (r.link_kind === 'expense') return expenseView(r.link_id, P.id, fd, refresh);
  if (r.link_kind === 'move') {
    const m = modal({ title: r.description, size: 'narrow' });
    put(m.body, h('p', {}, `${fmt.date(r.line_date)} — ${r.company} — ${num(r.cash_in || r.cash_out)}`), r.ref ? h('p', { class: 'help' }, 'القيد ' + r.ref) : null, r.detail ? h('p', {}, r.detail) : null);
    if (fd.manage) m.foot.append(h('button', { class: 'btn danger', onclick: async () => {
      const why = await askReason('إلغاء الحركة (يُلغى قيدها في الشركة)'); if (!why) return;
      if (await run(() => R('pool_cancel_move', { p_id: r.link_id, p_reason: why }), 'أُلغيت الحركة')) { m.close(); refresh(); }
    } }, 'إلغاء الحركة'));
    m.foot.append(h('span', { class: 'spacer' }), h('button', { class: 'btn', onclick: m.close }, 'إغلاق'));
  }
}

function custodyTable(rows, P, fd, refresh) {
  const tr = rows.map((c) => h('tr', { class: 'clickable', onclick: () => custodyScreen(P.id, fd, { custodyId: c.custody_id }, refresh) },
    h('td', {}, h('b', {}, c.employee_name), h('div', { class: 'help' }, `${c.employee_no} · ${c.company} · عهدة ${c.custody_no}`)),
    h('td', { class: 'wrap' }, c.purpose || '', c.project ? h('span', { class: 'help' }, ' — ' + c.project) : null),
    h('td', { class: 'num' }, num(c.received)), h('td', { class: 'num' }, num(Number(c.spent) + Number(c.spent_pending))),
    h('td', { class: 'num' }, Number(c.rejected) ? h('span', { class: 'neg' }, num(c.rejected)) : ''),
    h('td', { class: 'num' }, num(c.returned)), h('td', { class: 'num' }, h('b', {}, num(c.balance))),
    h('td', { class: 'ltr' }, c.last_voucher || '')));
  const tot = rows.reduce((s, c) => s + Number(c.balance), 0);
  return grid(['الموظف', 'الغرض', 'استلم', 'صرف', 'مرفوض', 'ردّ', 'الباقي معه', 'آخر سند'], tr,
    { empty: 'لا توجد عهد مفتوحة', foot: rows.length ? h('tr', {}, h('td', { colspan: 6 }, 'الإجمالي'), h('td', { class: 'num' }, num(tot)), h('td', {})) : null });
}

function settlementTable(rows, fd, refresh) {
  const cos = fd.members.map((m) => m.company);
  const tr = rows.map((s) => h('tr', { class: 'clickable', onclick: () => openSettlement(s.id, refresh) },
    h('td', {}, 'تصفية ' + s.settlement_no), h('td', {}, fmt.date(s.settlement_date)), h('td', { class: 'num' }, String(s.items)),
    cos.map((c) => h('td', { class: 'num' }, s.by_company?.[c] !== undefined ? num(s.by_company[c]) : '')),
    h('td', { class: 'num' }, h('b', {}, num(s.total))), h('td', {}, badge(SETS, s.state)),
    h('td', { class: 'help' }, bd((s.entries || []).map((e) => e.ref).join('، ')))));
  return grid(['التصفية', 'التاريخ', 'البنود', ...cos, 'الإجمالي', 'الحالة', 'القيود'], tr, { empty: 'لا توجد تصفيات' });
}

// ---------------------------------------------------------------------
// إنشاء الصندوق (مرة واحدة — للمدير)
// ---------------------------------------------------------------------
async function renderSetup(el) {
  if (!state.profile?.is_admin) return put(el, h('div', { class: 'notice' }, 'لم يُنشأ الصندوق المجمع بعد. يُنشئه مدير النظام.'));
  const { data: cash } = await acc.from('accounts').select('id, company_id, code, name').eq('is_cash_account', true).eq('is_postable', true).eq('status', 'active').order('code');
  const name = h('input', { class: 'input', value: 'الصندوق المجمع' });
  const date = dateIn(today());
  const rows = state.companies().map((c) => {
    const list = (cash || []).filter((a) => a.company_id === c.id);
    const use = h('input', { type: 'checkbox', checked: true });
    const share = sel([['', '— حساب الصندوق المجمع —'], ...list.map((a) => [a.id, `${a.code} — ${a.name}`])], list.find((a) => /مجمع/.test(a.name))?.id || '');
    const box = sel([['', '— صندوق الشركة —'], ...list.map((a) => [a.id, `${a.code} — ${a.name}`])], list.find((a) => /صندوق/.test(a.name) && !/مجمع/.test(a.name))?.id || '');
    return { c, use, share, box };
  });
  put(el, h('div', { class: 'card card-pad' },
    h('h3', {}, 'إنشاء الصندوق المجمع'),
    h('p', { class: 'help' }, 'قبل الإنشاء: أضف في دليل حسابات كل شركة حساب نقدية تفصيليًا جديدًا باسم «الصندوق المجمع» (بلا حركات). يتحرك هذا الحساب من شاشة المجمع فقط.'),
    h('div', { class: 'form-grid' }, F('الاسم', name, { req: true }), F('تاريخ البدء', date, { req: true })),
    grid(['', 'الشركة', 'حساب الصندوق المجمع في دفاترها', 'صندوقها (للتمويل والرد)'], rows.map((r) => h('tr', {}, h('td', {}, r.use), h('td', {}, r.c.name), h('td', {}, r.share), h('td', {}, r.box)))),
    h('div', { class: 'toolbar', style: { marginTop: '12px' } }, h('button', { class: 'btn primary', onclick: async () => {
      const members = rows.filter((r) => r.use.checked).map((r) => ({ company_id: r.c.id, share_account_id: r.share.value, box_account_id: r.box.value || null }));
      if (await run(() => R('pool_create', { p: { name: name.value, opened_date: date.value, members } }), 'أُنشئ الصندوق المجمع')) renderPool(el);
    } }, 'إنشاء الصندوق'))));
}

// ---------------------------------------------------------------------
// تمويل / تغذية / رد
// ---------------------------------------------------------------------
export async function fundDialog(pool, fd, kind, company, amount, done) {
  const titles = { funding: 'تمويل الصندوق المجمع من شركة', topup: 'تغذية الصندوق المجمع من شركة', return: 'ردّ من الصندوق المجمع إلى صندوق شركة' };
  const m = modal({ title: titles[kind], size: 'narrow' });
  const co = sel(fd.members.map((x) => [x.company_id, x.company]), company || fd.members[0]?.company_id);
  const k = kind === 'return' ? null : sel([['funding', 'تمويل'], ['topup', 'تغذية (لتغطية تصفية)']], kind);
  const amt = moneyIn(amount ?? '');
  const date = dateIn(today());
  const accSel = h('select', { class: 'input' });
  const note = h('input', { class: 'input', placeholder: 'اختياري' });
  // حساب عهد الموظفين في دفاتر الشركة يتطلب الموظف (افتتاح المجمع من عهدة مسجلة على حساب عهد)
  const emp = combo({ options: fd.empOpts, listKey: 'pool-emp', placeholder: 'الموظف' });
  const empField = F('الموظف (لحساب العهد)', emp.el, { req: true });
  const syncEmp = () => { const a = fd.accounts.find((x) => x.id === accSel.value); empField.style.display = a?.party_kind === 'employee' ? '' : 'none'; };
  accSel.onchange = syncEmp;
  // المصدر: حسابات النقدية أولًا (الصندوق عادةً)، ثم حسابات الأصول الأخرى (للافتتاح من حساب العهد مثلًا)
  const loadAcc = () => {
    const mb = fd.members.find((x) => x.company_id === co.value);
    const list = fd.accounts.filter((a) => a.company_id === co.value && a.id !== mb.share_account_id && (kind === 'return' ? a.cash : a.type === 'asset'))
      .sort((a, b) => Number(b.cash) - Number(a.cash));
    put(accSel, list.map((a) => h('option', { value: a.id, selected: a.id === mb.box_account_id }, `${a.code} — ${a.name}`)));
  };
  co.onchange = () => { loadAcc(); syncEmp(); }; loadAcc(); syncEmp();
  put(m.body, h('div', { class: 'form-grid' },
    F('الشركة', co, { req: true }), k ? F('النوع', k) : null, F('المبلغ', amt, { req: true }), F('التاريخ', date, { req: true }),
    F(kind === 'return' ? 'يُردّ إلى' : 'من حساب', accSel, { req: true, help: kind === 'return' ? 'صندوق الشركة' : 'صندوق الشركة عادةً (ويجوز حساب عهدة أو بنك عند الافتتاح)' }),
    kind === 'return' ? null : empField,
    F('ملاحظة', note, { wide: true })),
    h('p', { class: 'help' }, kind === 'return' ? 'القيد في الشركة: مدين صندوقها — دائن حساب الصندوق المجمع.' : 'القيد في الشركة: مدين حساب الصندوق المجمع — دائن الحساب المختار. يظهر للمدير العام «بانتظار المراجعة» كأي قيد.'));
  m.foot.append(h('button', { class: 'btn primary', onclick: async () => {
    const p = { pool_id: pool, company_id: co.value, amount: amt.value, date: date.value, account_id: accSel.value, note: note.value, kind: k?.value || kind,
      employee_id: empField.style.display === 'none' ? null : emp.id };
    const ok = await run(() => R(kind === 'return' ? 'pool_return' : 'pool_fund', { p }), kind === 'return' ? 'تم الرد' : 'تم التمويل');
    if (ok) { m.close(); done?.(); }
  } }, 'حفظ'), h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
}

// ---------------------------------------------------------------------
// عهدة الموظف: تسجيل المصاريف والصرف في شاشة واحدة
// ---------------------------------------------------------------------
function expenseRow(fd, defaults = {}, onChange) {
  const r = { kind: sel(ENTRY_KINDS.map((k) => [k, KINDS[k]]), defaults.kind || 'expense'),
    date: h('input', { class: 'input', type: 'date', value: defaults.date || today() }),
    desc: h('input', { class: 'input', placeholder: 'البيان' }),
    doc: sel(Object.entries(DOCS), 'none'), docNo: h('input', { class: 'input ltr', placeholder: 'رقمه' }),
    docDate: h('input', { class: 'input', type: 'date', title: 'تاريخ الفاتورة' }),
    name: sel([['', 'بدون اسم'], ...fd.members.map((m) => [m.company_id, 'باسم ' + m.company])], ''),
    sup: h('input', { class: 'input', placeholder: 'المورد' }), vatNo: h('input', { class: 'input ltr', placeholder: 'الرقم الضريبي', maxlength: 15 }),
    amount: moneyIn(''), vat: moneyIn('', { placeholder: 'الضريبة' }),
    proj: combo({ options: fd.projOpts(), listKey: 'pool-proj', value: defaults.project || null, placeholder: 'المشروع' }),
    emp: combo({ options: fd.empOpts, listKey: 'pool-emp', placeholder: 'الموظف' }),
    party: combo({ options: fd.supOpts, listKey: 'pool-sup', placeholder: 'المورد' }),
    files: h('input', { type: 'file', multiple: true, accept: 'image/*,application/pdf', class: 'pl-file-in' }) };
  // زر المرفق بالعربية (حقل الملف نفسه مخفي)
  const fileLbl = h('span');
  const fileBtn = h('label', { class: 'btn sm ghost pl-file' }, r.files, fileLbl);
  const showFiles = () => { const n = r.files.files.length; fileLbl.textContent = n ? `📎 ${n} ${n === 1 ? 'ملف' : 'ملفات'}` : '📎 صورة المستند'; };
  r.files.onchange = showFiles; showFiles();
  const L = (label, el) => h('label', { class: 'pl-mini' }, h('small', {}, label), el);
  const extra = h('div', { class: 'pl-row-extra' });
  const sync = () => {
    const k = r.kind.value; const d = r.doc.value;
    const showDoc = !['advance', 'cash_salary', 'supplier_payment'].includes(k);
    const hasDoc = showDoc && d !== 'none';
    put(extra,
      showDoc ? L('المستند', r.doc) : null,
      hasDoc ? [L('رقمه', r.docNo), L('تاريخه', r.docDate)] : null,
      showDoc ? L('باسم', r.name) : null,
      showDoc && (d === 'tax' || d === 'simplified') ? [L('المورد', r.sup), L('الرقم الضريبي للمورد', r.vatNo), L('منها ضريبة', r.vat)] : null,
      k === 'advance' || k === 'cash_salary' ? L('الموظف', r.emp.el) : null,
      k === 'supplier_payment' ? L('المورد', r.party.el) : null,
      fileBtn);
    onChange?.();
  };
  r.kind.onchange = sync; r.doc.onchange = sync; r.amount.oninput = () => onChange?.();
  sync();
  r.el = h('div', { class: 'pl-row' }, h('div', { class: 'pl-row-main' }, L('التاريخ', r.date), L('النوع', r.kind), L('البيان', r.desc), L('المشروع', r.proj.el), L('المبلغ شامل الضريبة', r.amount)), extra);
  r.value = () => {
    const k = r.kind.value; const showDoc = !['advance', 'cash_salary', 'supplier_payment'].includes(k);
    return { kind: k, expense_date: r.date.value, description: r.desc.value, amount: r.amount.value || null,
      doc_type: showDoc ? r.doc.value : 'none', doc_no: showDoc && r.doc.value !== 'none' ? (r.docNo.value || null) : null,
      doc_date: showDoc && r.doc.value !== 'none' ? (r.docDate.value || null) : null,
      name_company_id: showDoc ? (r.name.value || null) : null, supplier_name: r.sup.value || null, supplier_vat: r.vatNo.value || null,
      vat_amount: r.vat.value || 0, project_id: r.proj.id, employee_id: r.emp.id, party_id: r.party.id };
  };
  r.filled = () => !!(r.desc.value.trim() || Number(r.amount.value));
  return r;
}

async function uploadFiles(id, company, list) {
  for (const f of list) {
    if (f.size > 15 * 1024 * 1024) { toast(`${f.name}: أكبر من 15 ميجا`, 'bad'); continue; }
    const path = `${company}/pool/${id}/${crypto.randomUUID()}-${f.name.replace(/[^\w.\-؀-ۿ]+/g, '_')}`;
    try {
      const { error } = await sb.storage.from('attachments').upload(path, f, { contentType: f.type, upsert: false });
      if (error) throw error;
      const { error: e2 } = await sb.schema('core').from('attachments').insert({ path, file_name: f.name, mime_type: f.type, size_bytes: f.size,
        subject_table: 'accounting.pool_expenses', subject_id: id, company_id: company });
      if (e2) throw e2;
    } catch (x) { toast(`تعذّر رفع ${f.name}: ${x.message || x}`, 'bad'); }
  }
}

export async function custodyScreen(pool, fd, { custodyId = null } = {}, done) {
  const m = modal({ title: 'عهدة موظف — تسجيل المصاريف والصرف', size: 'wide' });
  let cu = null;
  if (custodyId) {
    const list = await R('pool_custody_list', { p_pool: pool, p_state: 'all' });
    cu = list.find((c) => c.custody_id === custodyId);
  }
  const manage = fd.manage;
  const empCombo = combo({ options: fd.empOpts, listKey: 'pool-emp', placeholder: 'اختر الموظف', value: cu?.employee_id || null,
    onChange: async () => { await pickEmployee(); } });
  const purpose = h('input', { class: 'input', placeholder: 'الغرض (مثال: مصاريف موقع CEER)' });
  const project = combo({ options: fd.projOpts(), listKey: 'pool-proj', placeholder: 'المشروع (اختياري)' });
  const head = h('div'); const rowsBox = h('div', { class: 'pl-rows' }); const sumBox = h('div', { class: 'pl-sum' });
  const rows = [];
  let drawLinks = null;
  const amount = moneyIn('', { placeholder: '0.00' });
  const allRec = h('input', { type: 'checkbox' });
  const allLbl = h('span');
  let balance = 0;
  const calc = () => {
    const rec = rows.filter((r) => r.filled()).reduce((s, r) => s + (Number(r.value().amount) || 0), 0);
    const n = rows.filter((r) => r.filled()).length; const a = Number(amount.value) || 0;
    put(sumBox, h('table', { class: 'pl-sumt' },
      h('tr', {}, h('td', {}, 'الرصيد المسجل قبل الصرف'), h('td', { class: 'num' }, num(balance))),
      h('tr', {}, h('td', {}, `المصاريف المسجلة (${n})`), h('td', { class: 'num' }, rec ? '− ' + num(rec) : '0.00')),
      h('tr', {}, h('td', {}, 'الرصيد بعد المصاريف'), h('td', { class: 'num' }, num(balance - rec))),
      h('tr', {}, h('td', {}, 'المبلغ المصروف الآن'), h('td', { class: 'num' }, a ? '+ ' + num(a) : '0.00')),
      h('tr', { class: 'tot' }, h('td', {}, 'الرصيد الجديد'), h('td', { class: 'num' }, num(balance - rec + a)))));
  };
  const addRow = () => { const r = expenseRow(fd, { project: cu?.project_id || project.id }, calc); rows.push(r); rowsBox.append(r.el); calc(); };
  amount.oninput = calc;
  async function pickEmployee() {
    const emp = empCombo.id;
    if (!emp) { balance = 0; put(head); calc(); return; }
    const list = await R('pool_custody_list', { p_pool: pool, p_state: 'open' });
    cu = list.find((c) => c.employee_id === emp) || null;
    drawHead();
  }
  function drawHead() {
    const e = fd.employees.find((x) => x.id === (cu?.employee_id || empCombo.id));
    balance = cu ? Number(cu.balance) : 0;
    put(allLbl, ` سجلت كل مصاريف ${e?.name || 'الموظف'}`);
    put(head, h('div', { class: 'pl-cu-head' },
      h('div', {}, h('b', { class: 'pl-name' }, e ? `${e.name} · موظف ${e.no}` : 'اختر الموظف'),
        h('div', { class: 'help' }, cu ? bd(`عهدة ${cu.custody_no} · مفتوحة من ${fmt.date(cu.opened_date)}${cu.purpose ? ' · ' + cu.purpose : ''}${cu.project ? ' · ' + cu.project : ''}${cu.last_voucher ? ' · آخر سند ' + cu.last_voucher : ''}`)
          : e ? 'لا توجد عهدة مفتوحة — يُفتح له عهدة جديدة بأول صرف' : ''),
        !cu && e && manage ? h('div', { class: 'form-grid', style: { marginTop: '8px' } }, F('الغرض', purpose), F('المشروع', project.el)) : null),
      h('div', { class: 'pl-kpi' }, h('small', {}, 'الرصيد الحالي'), h('b', {}, num(balance)))),
      cu && Number(cu.rejected) ? h('div', { class: 'notice bad' }, `عليه مصروفات مرفوضة بـ ${num(cu.rejected)} — داخلة في رصيده`) : null);
    calc(); drawLinks?.();
  }
  const links = h('div', { class: 'toolbar', style: { marginTop: '10px' } });
  drawLinks = () => put(links, cu ? [
    h('button', { class: 'btn ghost', onclick: () => custodyStatement(cu.custody_id, fd) }, 'كشف العهدة'),
    h('button', { class: 'btn ghost', onclick: () => vouchersOf(cu, fd, () => { m.close(); done?.(); }) }, 'سندات الموظف'),
    manage ? h('button', { class: 'btn ghost', onclick: () => returnDialog(cu, () => { m.close(); done?.(); }) }, 'سند ردّ / إقفال العهدة') : null] : null);
  put(m.body,
    !custodyId ? F('الموظف', empCombo.el, { req: true }) : null,
    head,
    h('div', { class: 'section-title' }, 'المصاريف المسجلة اليوم', h('span', { class: 'help' }, ' — كل صف مصروف بمستنده؛ الصورة اختيارية إلا لما تشترطه الشركة')),
    rowsBox,
    h('button', { class: 'btn ghost', onclick: addRow }, '＋ إضافة مصروف'),
    manage ? h('div', { class: 'pl-issue' },
      h('div', {}, h('div', { class: 'section-title', style: { marginTop: 0 } }, 'صرف جديد'), F('المبلغ', amount),
        h('label', { class: 'check', style: { marginTop: '8px' } }, allRec, allLbl),
        h('div', { class: 'help' }, 'الرصيد على السند يُكتب «حسب المسجل حتى تاريخه» — سجّل كل ما أحضره الموظف قبل الصرف.')),
      sumBox) : sumBox,
    links);
  addRow(); drawHead(); drawLinks();
  const save = async (issue) => {
    const exps = rows.filter((r) => r.filled());
    if (!cu && !empCombo.id) return toast('اختر الموظف', 'bad');
    if (issue && !Number(amount.value)) return toast('اكتب مبلغ الصرف', 'bad');
    const p = { pool_id: pool, custody_id: cu?.custody_id || null, employee_id: cu ? null : empCombo.id, date: today(),
      purpose: purpose.value, project_id: project.id, expenses: exps.map((r) => r.value()), amount: issue ? amount.value : 0, all_recorded: allRec.checked };
    const res = await run(() => R('pool_custody_op', { p }), issue ? 'حُفظ وصُرف' : 'حُفظت المصاريف');
    if (!res) return;
    const ids = res.expense_ids || [];
    for (let i = 0; i < exps.length; i++) {
      const files = [...exps[i].files.files];
      if (files.length && ids[i]) await uploadFiles(ids[i], exps[i].value().name_company_id || fd.members[0].company_id, files);
    }
    m.close(); done?.();
    if (issue && res.voucher_id) printVoucher(res.voucher_id);
  };
  if (manage) m.foot.append(h('button', { class: 'btn primary', onclick: () => save(true) }, 'حفظ وصرف وطباعة السند'));
  m.foot.append(h('button', { class: 'btn', onclick: () => save(false) }, 'حفظ المصاريف فقط'), h('span', { class: 'spacer' }), h('button', { class: 'btn', onclick: m.close }, 'إغلاق'));
}

// سند ردّ من العهدة، وإقفالها إذا صار رصيدها صفرًا
function returnDialog(cu, done) {
  const m = modal({ title: `سند ردّ — ${cu.employee_name}`, size: 'narrow' });
  const amt = moneyIn(Number(cu.balance) > 0 ? cu.balance : '');
  const date = dateIn(today()); const note = h('input', { class: 'input' }); const close = h('input', { type: 'checkbox', checked: true });
  put(m.body, h('p', {}, `الرصيد المسجل على الموظف: ${num(cu.balance)}`), h('div', { class: 'form-grid' },
    F('المبلغ المردود', amt), F('التاريخ', date), F('ملاحظة', note, { wide: true })),
    h('label', { class: 'check' }, close, ' إقفال العهدة إذا أصبح رصيدها صفرًا'));
  m.foot.append(h('button', { class: 'btn primary', onclick: async () => {
    const res = await run(() => R('pool_custody_return', { p_custody: cu.custody_id, p_amount: Number(amt.value) || 0, p_date: date.value, p_note: note.value, p_close: close.checked && Number(cu.balance) - (Number(amt.value) || 0) === 0 }), 'تم');
    if (res) { m.close(); done?.(); if (res.voucher_id) printVoucher(res.voucher_id); }
  } }, 'حفظ وطباعة'), h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
}

async function vouchersOf(cu, fd, done) {
  const m = modal({ title: `سندات ${cu.employee_name}`, size: '' });
  const { data } = await acc.from('pool_vouchers').select('*').eq('employee_id', cu.employee_id).order('serial', { ascending: false });
  const KV = { issue: 'صرف', opening: 'رصيد افتتاحي', return: 'ردّ' };
  put(m.body, grid(['رقم السند', 'التاريخ', 'النوع', 'المبلغ', 'قبل', 'بعد', ''], (data || []).map((v) => h('tr', { class: v.status === 'cancelled' ? 'muted' : '' },
    h('td', { class: 'ltr' }, v.voucher_no), h('td', {}, fmt.date(v.voucher_date)), h('td', {}, KV[v.kind], v.status === 'cancelled' ? h('span', { class: 'badge bad' }, 'ملغى') : null),
    h('td', { class: 'num' }, num(v.amount)), h('td', { class: 'num' }, num(v.balance_before)), h('td', { class: 'num' }, num(v.balance_after)),
    h('td', {}, h('button', { class: 'btn sm', onclick: () => printVoucher(v.id) }, 'طباعة'),
      fd.manage && v.status === 'active' ? h('button', { class: 'btn sm danger', onclick: async () => {
        const why = await askReason(`إلغاء السند ${v.voucher_no}`); if (!why) return;
        if (await run(() => R('pool_cancel_voucher', { p_id: v.id, p_reason: why }), 'أُلغي السند')) { m.close(); done?.(); }
      } }, 'إلغاء') : null)))));
  m.foot.append(h('button', { class: 'btn', onclick: m.close }, 'إغلاق'));
}

async function voucherView(id, fd, refresh) {
  const v = await run(() => R('pool_voucher', { p_id: id }));
  if (!v) return;
  const m = modal({ title: bd(`سند ${v.voucher_no} — ${v.employee_name}`), size: 'narrow' });
  put(m.body, voucherBody(v));
  m.foot.append(h('button', { class: 'btn primary', onclick: () => printVoucher(id) }, 'طباعة'), h('button', { class: 'btn', onclick: m.close }, 'إغلاق'));
}

function voucherBody(v) {
  const title = v.kind === 'return' ? 'سند ردّ عهدة' : v.kind === 'opening' ? 'سند رصيد افتتاحي لعهدة' : 'سند صرف عهدة';
  const row = (k, val, b = false) => h('tr', {}, h('th', {}, k), h('td', {}, b ? h('b', {}, val) : val));
  return h('div', { class: 'pl-voucher' },
    h('div', { class: 'pl-v-head' }, h('div', {}, h('div', { class: 'pl-v-title' }, title), h('div', { class: 'help' }, bd(`${v.pool_name} · ${fmt.date(v.voucher_date)}`))),
      h('div', { class: 'pl-v-no' }, h('small', {}, 'رقم السند'), h('b', { class: 'ltr' }, v.voucher_no))),
    v.status === 'cancelled' ? h('div', { class: 'notice bad' }, 'ملغى: ' + (v.cancel_reason || '')) : null,
    h('table', { class: 'pl-v-table' }, h('tbody', {},
      row(v.kind === 'return' ? 'استلمنا من' : 'صرفنا إلى', `${v.employee_name} — موظف ${v.employee_no} (${v.company})`),
      row('العهدة', bd(`عهدة ${v.custody_no}${v.project ? ' — ' + v.project : ''}`)),
      row('الرصيد المسجل قبل ' + (v.kind === 'return' ? 'الرد' : 'الصرف'), bd(num(v.balance_before))),
      Number(v.recorded_amount) ? row(`المصاريف المسجلة (${v.recorded_count})`, bd('− ' + num(v.recorded_amount))) : null,
      row(v.kind === 'return' ? 'المبلغ المردود' : 'المبلغ المصروف', [bd(num(v.amount)), ' — ', amountInWords(v.amount)], true),
      row('الرصيد الجديد على الموظف (حسب المسجل حتى تاريخه)', bd(num(v.balance_after)), true),
      v.purpose ? row('الغرض', v.purpose) : null, v.note ? row('ملاحظة', v.note) : null)),
    (v.expenses || []).length ? h('table', { class: 'pl-v-exp' }, h('thead', {}, h('tr', {}, h('th', {}, 'التاريخ'), h('th', {}, 'المصاريف المسجلة'), h('th', {}, 'المستند'), h('th', {}, 'المبلغ'))),
      h('tbody', {}, v.expenses.map((x) => h('tr', {}, h('td', {}, bd(fmt.date(x.date))), h('td', {}, x.description), h('td', {}, bd(x.doc)), h('td', { class: 'num' }, num(x.amount)))))) : null);
}

export async function printVoucher(id) {
  const v = await run(() => R('pool_voucher', { p_id: id }));
  if (!v) return;
  printDoc(voucherBody(v), { title: '', companies: v.pool_name, half: true, copies: 2, signs: [v.kind === 'return' ? 'المسلِّم' : 'المستلم', 'أمين الصندوق', 'المدير العام'], docTitle: `سند ${v.voucher_no}` });
}

// كشف العهدة (عرض وطباعة)
export async function custodyStatement(custodyId, fd) {
  const m = modal({ title: 'كشف العهدة', size: 'wide' });
  const [rows, list] = await Promise.all([R('pool_custody_statement', { p_custody: custodyId }), R('pool_custody_list', { p_pool: fd.pool.id, p_state: 'all' })]);
  const cu = list.find((c) => c.custody_id === custodyId) || {};
  const KV = { voucher_issue: 'سند صرف', voucher_opening: 'رصيد افتتاحي', voucher_return: 'سند ردّ' };
  const body = h('div', {},
    h('div', { class: 'pl-cu-head' }, h('div', {}, h('b', { class: 'pl-name' }, `${cu.employee_name || ''} · موظف ${cu.employee_no || ''}`),
      h('div', { class: 'help' }, bd(`عهدة ${cu.custody_no || ''} · ${fd.pool.name} · فُتحت ${fmt.date(cu.opened_date)}${cu.purpose ? ' · ' + cu.purpose : ''}${cu.state === 'closed' ? ' · مقفلة' : ''}`))),
      h('div', { class: 'pl-kpi' }, h('small', {}, 'الباقي معه'), h('b', {}, num(cu.balance)))),
    grid(['التاريخ', 'البيان', 'المستند', 'على', 'المشروع', 'استلم', 'صرف', 'الباقي', 'الحالة'],
      rows.map((r) => h('tr', { class: r.state === 'rejected' ? 'pl-rej' : '' },
        h('td', {}, fmt.date(r.line_date)),
        h('td', { class: 'wrap' }, KV[r.kind] ? h('b', {}, KV[r.kind] + ' ' + bd(r.ref)) : bd(r.description), KV[r.kind] && r.description.includes('—') ? h('span', { class: 'help' }, ' ' + bd(r.description.replace(/^[^—]*—\s*/, ''))) : null,
          r.note ? h('div', { class: 'help' }, r.note) : null),
        h('td', { class: 'wrap' }, bd(r.doc), r.attachments ? h('span', { class: 'help' }, ` 📎${r.attachments}`) : null),
        h('td', {}, r.company || ''), h('td', {}, r.project || ''),
        h('td', { class: 'num' }, Number(r.received) ? num(r.received) : ''), h('td', { class: 'num' }, Number(r.spent) ? num(r.spent) : ''),
        h('td', { class: 'num' }, h('b', {}, num(r.balance))),
        h('td', {}, r.kind.startsWith('expense') ? [badge(EXP, r.state), r.entry_ref ? h('span', { class: 'help' }, ' ' + r.entry_ref) : null] : ''))),
      { foot: h('tr', {}, h('td', { colspan: 5 }, 'الإجمالي'),
        h('td', { class: 'num' }, num(rows.reduce((s, r) => s + Number(r.received || 0), 0))),
        h('td', { class: 'num' }, num(rows.reduce((s, r) => s + Number(r.spent || 0), 0))),
        h('td', { class: 'num' }, num(cu.balance)), h('td', {})) }),
    h('p', { class: 'help' }, 'المصروف المرفوض يظهر في «صرف» و«استلم» معًا: يعود مبلغه على رصيد الموظف حتى يحضر مستندًا مقبولًا أو يرده.'));
  put(m.body, body);
  m.foot.append(h('button', { class: 'btn primary', onclick: () => printDoc(body, { title: 'كشف عهدة', companies: fd.pool.name, period: `حتى ${today()}`, signs: ['صاحب العهدة', 'المحاسب', 'المدير العام'], docTitle: `كشف عهدة ${cu.employee_name}` }) }, 'طباعة'),
    h('button', { class: 'btn', onclick: m.close }, 'إغلاق'));
}

// ---------------------------------------------------------------------
// مصروف مباشر من نقد المجمع، وعرض مصروف
// ---------------------------------------------------------------------
async function expenseDialog(pool, fd, ex, done) {
  const m = modal({ title: ex ? 'تعديل مصروف' : 'مصروف من نقد الصندوق المجمع', size: 'wide' });
  const r = expenseRow(fd, { date: ex?.expense_date, kind: ex?.kind, project: ex?.project_id });
  if (ex) {
    r.desc.value = ex.description; r.amount.value = ex.amount; r.doc.value = ex.doc_type; r.docNo.value = ex.doc_no || ''; r.docDate.value = ex.doc_date || '';
    r.name.value = ex.name_company_id || ''; r.sup.value = ex.supplier_name || ''; r.vatNo.value = ex.supplier_vat || ''; r.vat.value = Number(ex.vat_amount) || '';
    r.doc.dispatchEvent(new Event('change'));
  }
  put(m.body, h('p', { class: 'help' }, 'يُسجَّل المصروف على نقد المجمع، ولا يدخل دفاتر أي شركة إلا بالتصفية بعد مراجعة المدير العام.'), r.el);
  m.foot.append(h('button', { class: 'btn primary', onclick: async () => {
    const p = { ...r.value(), pool_id: pool, id: ex?.id || null };
    const id = await run(() => R('pool_save_expense', { p }), 'حُفظ');
    if (!id) return;
    const files = [...r.files.files];
    if (files.length) await uploadFiles(id, p.name_company_id || fd.members[0].company_id, files);
    m.close(); done?.();
  } }, 'حفظ'), h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
}

async function expenseView(id, pool, fd, done) {
  const list = await R('pool_expense_list', { p_pool: pool, p_state: 'all' });
  const x = list.find((e) => e.id === id);
  if (!x) return;
  const m = modal({ title: 'مصروف — ' + x.description, size: '' });
  const { data: att } = await sb.schema('core').from('attachments').select('id, path, file_name').eq('subject_table', 'accounting.pool_expenses').eq('subject_id', id).eq('status', 'active');
  const openFile = async (path) => { const { data, error } = await sb.storage.from('attachments').createSignedUrl(path, 300); if (error) return toast(error.message, 'bad'); window.open(data.signedUrl, '_blank', 'noopener'); };
  const row = (k, v) => (v ? h('tr', {}, h('th', {}, k), h('td', {}, v)) : null);
  put(m.body, h('div', { class: 'notice' }, badge(EXP, x.state), x.last_note ? ' ' + x.last_note : ''),
    h('table', { class: 'grid report pr-info' }, h('tbody', {},
      row('النوع', KINDS[x.kind]), row('من', x.holder ? 'عهدة ' + x.holder : 'نقد الصندوق المجمع'), row('التاريخ', fmt.date(x.expense_date)),
      row('المستند', [DOCS[x.doc_type], x.doc_no, x.doc_date ? 'بتاريخ ' + fmt.date(x.doc_date) : '', x.name_company ? 'باسم ' + x.name_company : ''].filter(Boolean).join(' — ')),
      row('المورد', [x.supplier_name, x.supplier_vat].filter(Boolean).join(' — ')), row('المبلغ', h('b', {}, num(x.amount))), row('منها ضريبة', Number(x.vat_amount) ? num(x.vat_amount) : null),
      row('الموظف', x.employee), row('المورد (سداد)', x.party), row('المشروع', x.project), row('على شركة', x.target_company), row('الحساب', x.account), row('أدخله', x.entered_by))),
    h('div', { class: 'section-title' }, 'المرفقات'),
    (att || []).length ? h('ul', { class: 'pr-files' }, att.map((a) => h('li', {}, h('button', { class: 'btn ghost sm', onclick: () => openFile(a.path) }, '📎 ' + a.file_name)))) : h('div', { class: 'help' }, 'لا توجد مرفقات'),
    fd.manage && x.state !== 'posted' ? h('div', { class: 'field' }, h('label', {}, 'إضافة صورة المستند'), h('input', { type: 'file', multiple: true, accept: 'image/*,application/pdf',
      onchange: async (e) => { await uploadFiles(id, x.name_company_id || fd.members[0].company_id, [...e.target.files]); toast('رُفعت', 'ok'); m.close(); expenseView(id, pool, fd, done); } })) : null);
  if (fd.manage && ['recorded', 'rejected'].includes(x.state) && !['shortage', 'surplus'].includes(x.kind)) {
    if (!x.custody_id) m.foot.append(h('button', { class: 'btn', onclick: () => { m.close(); expenseDialog(pool, fd, x, done); } }, 'تعديل'));
    if (x.state === 'rejected') m.foot.append(h('button', { class: 'btn', onclick: async () => { if (await run(() => R('pool_expense_reopen', { p_id: id }), 'أُعيد «مسجلًا»')) { m.close(); done?.(); } } }, 'إعادته «مسجلًا» بعد التصحيح'));
    m.foot.append(h('button', { class: 'btn danger', onclick: async () => {
      const why = await askReason('حذف المصروف'); if (!why) return;
      if (await run(() => R('pool_cancel_expense', { p_id: id, p_reason: why }), 'حُذف')) { m.close(); done?.(); }
    } }, 'حذف'));
  }
  m.foot.append(h('span', { class: 'spacer' }), h('button', { class: 'btn', onclick: m.close }, 'إغلاق'));
}

// ---------------------------------------------------------------------
// التصفية
// ---------------------------------------------------------------------
async function newSettlement(pool, done) {
  const m = modal({ title: 'تصفية جديدة', size: 'narrow' });
  const date = dateIn(today());
  put(m.body, F('تاريخ قيود التصفية', date, { help: 'تدخل كل المصروفات المسجلة بتاريخه أو قبله. كل سطر يحمل رقم فاتورته وتاريخها كما في القيود العادية.' }));
  m.foot.append(h('button', { class: 'btn primary', onclick: async () => {
    const id = await run(() => R('pool_settlement_create', { p_pool: pool, p_date: date.value }));
    if (id) { m.close(); done?.(); openSettlement(id, done); }
  } }, 'إنشاء واقتراح التوزيع'), h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
}

export async function openSettlement(id, done) {
  const m = modal({ title: 'التصفية', size: 'full' });
  const redraw = async () => {
    let d, lines, fd;
    try {
      d = await R('pool_settlement_detail', { p_id: id });
      [lines, fd] = await Promise.all([R('pool_expense_list', { p_pool: d.pool_id, p_state: 'settlement', p_settlement: id }), formData(d.pool_id)]);
    } catch (e) { return put(m.body, h('div', { class: 'notice bad' }, e.message)); }
    m.el.querySelector('h2').textContent = bd(`تصفية ${d.no} — ${fmt.date(d.date)}`);
    const editable = d.state !== 'posted' && d.manage;
    const gmMode = d.state === 'pending' && d.gm;
    const lineUpdate = (x, p) => run(() => R('pool_settlement_line', { p_id: id, p_expense: x.id, p }));
    const tr = lines.map((x) => {
      const coSel = editable ? sel([['', '— اختر —'], ...fd.members.map((mb) => [mb.company_id, mb.company])], x.target_company_id || '',
        { onchange: async (e) => { if (await lineUpdate(x, { target_company_id: e.target.value || null })) redraw(); } }) : h('span', {}, x.target_company || '—');
      const accCombo = editable && x.target_company_id ? combo({ options: fd.accOpts(x.target_company_id), listKey: 'pool-acc', value: x.account_id,
        placeholder: 'الحساب', onChange: async () => { if (await lineUpdate(x, { account_id: accCombo.id })) redraw(); } }) : null;
      const projCombo = (editable || gmMode) && !x.alloc ? combo({ options: fd.projOpts(x.target_company_id), listKey: 'pool-proj', value: x.project_id,
        placeholder: 'المشروع', onChange: async () => { if (await lineUpdate(x, { project_id: projCombo.id })) redraw(); } }) : null;
      return h('tr', { class: x.doc_ok === false ? 'pl-rej' : '' },
        h('td', { class: 'wrap pl-st-exp' }, h('b', {}, x.description),
          h('div', { class: 'help' }, bd(`${fmt.date(x.expense_date)} · ${x.holder ? 'عهدة ' + x.holder : 'نقد المجمع'} · ${KINDS[x.kind]}`)),
          h('div', { class: 'help' }, bd([DOCS[x.doc_type], x.doc_no, x.doc_date && x.doc_type !== 'none' ? 'بتاريخ ' + fmt.date(x.doc_date) : '', x.supplier_name].filter(Boolean).join(' · ')), x.attachments ? ` 📎${x.attachments}` : ''),
          x.last_note ? h('div', { class: 'help neg' }, x.last_note) : null),
        h('td', {}, coSel, h('div', { class: 'help' }, x.reason || ''), x.doc_ok === false ? h('div', { class: 'help neg' }, 'لا تقبل المستند أو تشترط صورته') : null),
        h('td', {}, accCombo ? accCombo.el : h('span', {}, x.account || '—')),
        h('td', {}, x.alloc ? h('div', {}, x.alloc.map((p) => h('div', { class: 'help' }, bd(`${fd.projects.find((q) => q.id === p.project_id)?.code || 'بدون مشروع'}: ${num(p.amount)}`)))) : projCombo ? projCombo.el : h('span', {}, x.project || ''),
          (editable || gmMode) && ['expense', 'other', 'shortage', 'surplus'].includes(x.kind) ? h('button', { class: 'btn sm ghost', onclick: () => splitDialog(x, fd, async (alloc) => { if (await lineUpdate(x, { alloc })) redraw(); }) }, x.alloc ? 'تعديل التقسيم' : 'تقسيم على مشاريع') : null),
        h('td', { class: 'num' }, num(x.amount), Number(x.vat_amount) ? h('div', { class: 'help' }, 'منها ضريبة ' + num(x.vat_amount)) : null),
        h('td', { class: 'pl-st-act' }, h('button', { class: 'btn sm ghost', onclick: () => expenseView(x.id, d.pool_id, fd, redraw) }, 'عرض'),
          (editable || gmMode) ? h('button', { class: 'btn sm', onclick: async () => {
            const note = gmMode && !d.manage ? await askReason('سبب الاستبعاد (يعود المصروف للمحاسب)', { ok: 'استبعاد' }) : '';
            if (note === null) return;
            if (await run(() => R('pool_settlement_exclude', { p_id: id, p_ids: [x.id], p_note: note || null }), 'استُبعد')) redraw();
          } }, 'استبعاد') : null,
          gmMode && x.custody_id ? h('button', { class: 'btn sm danger', onclick: async () => {
            const note = await askReason('سبب الرفض (يعود المبلغ على صاحب العهدة)', { ok: 'رفض' }); if (!note) return;
            if (await run(() => R('pool_settlement_reject', { p_id: id, p_expense: x.id, p_note: note }), 'رُفض')) redraw();
          } }, 'رفض') : null));
    });
    put(m.body,
      h('div', { class: 'toolbar' }, badge(SETS, d.state), h('span', { class: 'help' }, `النسخة ${d.version}`),
        d.returned_note ? h('span', { class: 'notice bad' }, d.returned_note) : null),
      h('div', { class: 'pl-shares' }, d.companies.map((c) => {
        const short = Number(c.amount) > Number(c.share);
        return h('div', { class: 'card pl-share' + (short && d.state !== 'posted' ? ' bad' : '') }, h('b', {}, c.company),
          h('div', { class: 'help' }, `نصيبها ${num(c.amount)} · حصتها ${num(c.share)}`),
          d.state === 'posted' ? null : short ? [h('div', { class: 'neg' }, `تحتاج تغذية ${num(Number(c.amount) - Number(c.share))}`),
            d.manage ? h('button', { class: 'btn sm', onclick: () => fundDialog(d.pool_id, fd, 'topup', c.company_id, (Number(c.amount) - Number(c.share)).toFixed(2), redraw) }, 'تغذية') : null]
            : h('div', { class: 'ok-text' }, Number(c.amount) ? 'الحصة كافية' : ''));
      })),
      grid(['المصروف والمستند', 'على شركة', 'الحساب', 'المشروع', 'المبلغ', ''], tr,
        { cls: 'pl-st', empty: 'لا توجد مصروفات', foot: h('tr', {}, h('td', { colspan: 4 }, 'الإجمالي'), h('td', { class: 'num' }, num(lines.reduce((s, x) => s + (x.kind === 'surplus' ? -1 : 1) * Number(x.amount), 0))), h('td', {})) }),
      d.entries.length ? h('div', { class: 'toolbar' }, h('span', { class: 'help' }, 'القيود: '), d.entries.map((e) => h('button', { class: 'btn sm ghost', onclick: () => openEntry(e.entry_id) }, bd(`${e.company} ${e.ref}`)))) : null);
    put(m.foot);
    if (editable) {
      m.foot.append(h('button', { class: 'btn', onclick: () => addToSettlement(id, d.pool_id, d.date, redraw) }, 'إضافة مصروفات'));
      if (['draft', 'returned'].includes(d.state)) m.foot.append(h('button', { class: 'btn primary', onclick: async () => { if (await run(() => R('pool_settlement_submit', { p_id: id }), 'أُرسلت للمدير العام')) { redraw(); done?.(); } } }, 'إرسال للمدير العام'));
      m.foot.append(h('button', { class: 'btn danger', onclick: async () => {
        const why = await askReason('إلغاء التصفية (تعود مصروفاتها «مسجلة»)'); if (!why) return;
        if (await run(() => R('pool_settlement_cancel', { p_id: id, p_reason: why }), 'أُلغيت')) { m.close(); done?.(); }
      } }, 'إلغاء التصفية'));
    }
    if (gmMode) {
      m.foot.append(h('button', { class: 'btn primary', onclick: async () => {
        if (!await confirmDialog('اعتماد التصفية وترحيل قيودها في الشركات؟', { ok: 'اعتماد وترحيل' })) return;
        if (await run(() => R('pool_settlement_decide', { p_id: id, p_version: d.version, p_action: 'approve' }), 'اعتُمدت ورُحّلت')) { redraw(); done?.(); }
      } }, 'اعتماد وترحيل'),
      h('button', { class: 'btn', onclick: async () => {
        const note = await askReason('ملاحظتك للمحاسب', { ok: 'إعادة إلى المحاسب' }); if (!note) return;
        if (await run(() => R('pool_settlement_decide', { p_id: id, p_version: d.version, p_action: 'return', p_note: note }), 'أُعيدت')) { redraw(); done?.(); }
      } }, 'إعادة إلى المحاسب'));
    }
    if (d.state === 'posted' && d.manage) m.foot.append(h('button', { class: 'btn danger', onclick: async () => {
      const why = await askReason('إلغاء ترحيل التصفية (تُلغى قيودها وتحتاج مراجعة جديدة)'); if (!why) return;
      if (await run(() => R('pool_settlement_unpost', { p_id: id, p_reason: why }), 'أُلغي الترحيل')) { redraw(); done?.(); }
    } }, 'إلغاء الترحيل'));
    m.foot.append(h('span', { class: 'spacer' }), h('button', { class: 'btn', onclick: m.close }, 'إغلاق'));
  };
  redraw();
}

function splitDialog(x, fd, save) {
  const m = modal({ title: 'تقسيم على مشاريع — ' + x.description, size: '' });
  const base = Number(x.amount) - Number(x.vat_amount);
  const rows = []; const box = h('div'); const left = h('div', { class: 'help' });
  const recalc = () => { const s = rows.reduce((t, r) => t + (Number(r.amt.value) || 0), 0); left.textContent = `المجموع ${num(s)} من ${num(base)} — الباقي ${num(base - s)}`; };
  const add = (a = '', p = null) => {
    const r = { amt: moneyIn(a), pj: combo({ options: fd.projOpts(x.target_company_id), listKey: 'pool-proj', value: p, placeholder: 'المشروع' }) };
    r.amt.oninput = recalc; rows.push(r); box.append(h('div', { class: 'toolbar' }, r.amt, r.pj.el)); recalc();
  };
  (x.alloc || [{ amount: base, project_id: x.project_id }]).forEach((p) => add(p.amount, p.project_id));
  if (rows.length === 1) add('', null);
  put(m.body, h('p', { class: 'help' }, `المبلغ بدون الضريبة: ${num(base)}. الضريبة تبقى سطرًا واحدًا.`), box, h('button', { class: 'btn ghost', onclick: () => add() }, '＋ مشروع'), left);
  m.foot.append(h('button', { class: 'btn primary', onclick: () => {
    const alloc = rows.filter((r) => Number(r.amt.value)).map((r) => ({ amount: Number(r.amt.value), project_id: r.pj.id }));
    m.close(); save(alloc);
  } }, 'حفظ'), h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
}

async function addToSettlement(id, pool, date, done) {
  const list = (await R('pool_expense_list', { p_pool: pool, p_state: 'recorded' })).filter((x) => x.expense_date <= date);
  const m = modal({ title: 'إضافة مصروفات مسجلة', size: 'wide' });
  const checks = list.map((x) => ({ x, c: h('input', { type: 'checkbox', checked: true }) }));
  put(m.body, grid(['', 'التاريخ', 'البيان', 'من', 'المبلغ'], checks.map(({ x, c }) => h('tr', {}, h('td', {}, c), h('td', {}, fmt.date(x.expense_date)), h('td', {}, x.description), h('td', {}, x.holder || 'نقد المجمع'), h('td', { class: 'num' }, num(x.amount)))),
    { empty: 'لا توجد مصروفات مسجلة بتاريخ التصفية أو قبله' }));
  m.foot.append(h('button', { class: 'btn primary', onclick: async () => {
    const ids = checks.filter((k) => k.c.checked).map((k) => k.x.id); if (!ids.length) return m.close();
    if (await run(() => R('pool_settlement_add', { p_id: id, p_ids: ids }), 'أُضيفت')) { m.close(); done?.(); }
  } }, 'إضافة'), h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
}

export async function renderPoolSettlements(el) {
  const list = await poolList(true).catch(() => []);
  const P = currentPool(list);
  if (!P) return put(el, h('div', { class: 'notice' }, 'لم يُنشأ الصندوق المجمع بعد.'));
  const fd = await formData(P.id);
  const out = h('div');
  const rec = h('div');
  const draw = async () => {
    const [sets, recs] = await Promise.all([R('pool_settlement_list', { p_pool: P.id }), R('pool_expense_list', { p_pool: P.id, p_state: 'recorded' })]);
    put(out, h('div', { class: 'card' }, settlementTable(sets, fd, draw)));
    put(rec, h('div', { class: 'section-title' }, `مصروفات بانتظار التصفية (${recs.length})`),
      h('div', { class: 'card' }, grid(['التاريخ', 'البيان', 'النوع', 'المستند', 'من', 'المبلغ'], recs.map((x) => h('tr', { class: 'clickable', onclick: () => expenseView(x.id, P.id, fd, draw) },
        h('td', {}, fmt.date(x.expense_date)), h('td', { class: 'wrap' }, x.description, x.last_note ? h('div', { class: 'help neg' }, x.last_note) : null), h('td', {}, KINDS[x.kind]),
        h('td', {}, [DOCS[x.doc_type], x.doc_no, x.name_company ? 'باسم ' + x.name_company : ''].filter(Boolean).join(' — '), x.attachments ? ` 📎${x.attachments}` : ''),
        h('td', {}, x.holder || 'نقد المجمع'), h('td', { class: 'num' }, num(x.amount)))), { empty: 'لا توجد' })));
  };
  put(el, h('div', { class: 'card', style: { marginBottom: '12px' } }, h('div', { class: 'toolbar' }, h('b', {}, P.name), h('div', { class: 'grow' }),
    fd.manage ? h('button', { class: 'btn primary', onclick: () => newSettlement(P.id, draw) }, 'تصفية جديدة') : null)), out, rec);
  draw();
}

// ---------------------------------------------------------------------
// العهد
// ---------------------------------------------------------------------
export async function renderPoolCustodies(el) {
  const list = await poolList(true).catch(() => []);
  const P = currentPool(list);
  if (!P) return put(el, h('div', { class: 'notice' }, 'لم يُنشأ الصندوق المجمع بعد.'));
  const fd = await formData(P.id);
  const st = sel([['open', 'المفتوحة'], ['closed', 'المقفلة'], ['all', 'الكل']], 'open', { style: { width: 'auto' } });
  const out = h('div');
  const draw = async () => put(out, h('div', { class: 'card' }, custodyTable(await R('pool_custody_list', { p_pool: P.id, p_state: st.value }), P, fd, draw)));
  st.onchange = draw;
  put(el, h('div', { class: 'card', style: { marginBottom: '12px' } }, h('div', { class: 'toolbar' }, h('b', {}, P.name), st, h('div', { class: 'grow' }),
    fd.manage ? h('button', { class: 'btn primary', onclick: () => custodyScreen(P.id, fd, {}, draw) }, 'صرف عهدة') : null,
    fd.manage ? h('button', { class: 'btn', onclick: () => openingCustody(P.id, fd, draw) }, 'رصيد افتتاحي لعهدة') : null)), out);
  draw();
}

// الرصيد الافتتاحي لعهدة مفتوحة عند بدء الصندوق (يُحسب من نقد المجمع كأي صرف)
function openingCustody(pool, fd, done) {
  const m = modal({ title: 'رصيد افتتاحي لعهدة', size: 'narrow' });
  const emp = combo({ options: fd.empOpts, listKey: 'pool-emp', placeholder: 'الموظف' });
  const amt = moneyIn(''); const date = dateIn(fd.pool.opened_date); const purpose = h('input', { class: 'input' });
  put(m.body, h('p', { class: 'help' }, 'موّل المجمع أولًا بما يشمل هذه العهد (حصة كل شركة)، ثم سجّل رصيد كل عهدة مفتوحة.'),
    h('div', { class: 'form-grid' }, F('الموظف', emp.el, { req: true }), F('الرصيد', amt, { req: true }), F('التاريخ', date), F('الغرض', purpose)));
  m.foot.append(h('button', { class: 'btn primary', onclick: async () => {
    const res = await run(() => R('pool_custody_op', { p: { pool_id: pool, employee_id: emp.id, amount: amt.value, date: date.value, kind: 'opening', purpose: purpose.value } }), 'سُجّل');
    if (res) { m.close(); done?.(); if (res.voucher_id) printVoucher(res.voucher_id); }
  } }, 'حفظ'), h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
}

// عهدتي في المجمع (لصاحب العهدة): كشفه، وتسجيل مصاريفه
export async function renderMyPool(el) {
  const mine = await R('pool_my_custodies', {}).catch(() => []);
  if (!mine.length) return put(el, h('div', { class: 'notice' }, 'لا توجد لك عهدة في الصندوق المجمع.'));
  const c = mine[0];
  const fd = await formData(c.pool_id);
  put(el, h('div', { class: 'card card-pad' }, h('div', { class: 'pl-cu-head' }, h('div', {}, h('b', { class: 'pl-name' }, 'عهدتي — ' + c.pool), h('div', { class: 'help' }, `عهدة ${c.custody_no} · ${c.state === 'open' ? 'مفتوحة' : 'مقفلة'}`)),
    h('div', { class: 'pl-kpi' }, h('small', {}, 'الرصيد'), h('b', {}, num(c.balance)))),
    h('div', { class: 'toolbar' },
      c.state === 'open' ? h('button', { class: 'btn primary', onclick: () => custodyScreen(c.pool_id, fd, { custodyId: c.custody_id }, () => renderMyPool(el)) }, 'تسجيل مصاريف') : null,
      h('button', { class: 'btn', onclick: () => custodyStatement(c.custody_id, fd) }, 'كشف العهدة'))));
}

// ---------------------------------------------------------------------
// الجرد: صندوق الشركة أو الصندوق المجمع
// ---------------------------------------------------------------------
export async function countDialog({ scope = 'pool', pool = null, fd = null, existing = null } = {}, done) {
  const m = modal({ title: existing ? `جرد رقم ${existing.count_no}` : 'جرد جديد', size: '' });
  const sc = existing ? null : sel([['pool', 'الصندوق المجمع'], ['box', 'صندوق شركة']], scope);
  const date = dateIn(existing?.count_date || today());
  const boxSel = h('select', { class: 'input' }); const adjSel = h('select', { class: 'input' });
  const { data: cash } = await acc.from('accounts').select('id, company_id, code, name').eq('is_cash_account', true).eq('is_postable', true).eq('status', 'active').order('code');
  const { data: adjs } = await acc.from('accounts').select('id, company_id, code, name').in('account_type', ['expense', 'revenue']).eq('is_postable', true).eq('status', 'active').order('code');
  const poolAcc = new Set((fd?.members || []).map((x) => x.share_account_id));
  const boxes = (cash || []).filter((a) => !poolAcc.has(a.id) && !/مجمع/.test(a.name) && state.companies().some((c) => c.id === a.company_id));
  put(boxSel, boxes.map((a) => h('option', { value: a.id, selected: a.id === existing?.account_id }, `${state.companyName(a.company_id)} — ${a.code} ${a.name}`)));
  const loadAdj = () => {
    const b = boxes.find((a) => a.id === boxSel.value);
    put(adjSel, h('option', { value: '' }, '— حساب العجز والزيادة —'), (adjs || []).filter((a) => a.company_id === b?.company_id)
      .map((a) => h('option', { value: a.id, selected: a.id === existing?.adj_account_id || (!existing && /عجز/.test(a.name)) }, `${a.code} — ${a.name}`)));
  };
  boxSel.onchange = loadAdj; loadAdj();
  const ins = DENOMS.map((d) => ({ d, i: h('input', { class: 'input num', type: 'number', min: '0', step: '1', value: existing?.denominations?.[d] ?? '' }) }));
  const coins = moneyIn(existing?.coins || ''); const note = h('input', { class: 'input', value: existing?.note || '' });
  const total = h('b');
  const calc = () => { total.textContent = num(ins.reduce((s, x) => s + x.d * (Number(x.i.value) || 0), 0) + (Number(coins.value) || 0)); };
  ins.forEach((x) => { x.i.oninput = calc; }); coins.oninput = calc; calc();
  const boxFields = h('div', { class: 'form-grid' }, F('الصندوق', boxSel), F('حساب العجز والزيادة', adjSel, { help: 'يُقيَّد الفرق عليه بقيد مقترح بعد اعتماد المدير العام' }));
  const toggle = () => { boxFields.style.display = (sc ? sc.value : existing.scope) === 'box' ? '' : 'none'; };
  if (sc) sc.onchange = toggle; toggle();
  put(m.body, h('div', { class: 'form-grid' }, sc ? F('ماذا يُجرد', sc) : null, F('تاريخ الجرد', date)), boxFields,
    h('table', { class: 'grid report pl-denoms' }, h('thead', {}, h('tr', {}, h('th', {}, 'الفئة'), h('th', {}, 'العدد'))),
      h('tbody', {}, ins.map((x) => h('tr', {}, h('td', {}, String(x.d)), h('td', {}, x.i))), h('tr', {}, h('td', {}, 'هللات وكسور'), h('td', {}, coins)))),
    h('p', {}, 'المعدود: ', total), F('ملاحظة', note, { wide: true }),
    h('p', { class: 'help' }, 'الرصيد الدفتري يحسبه النظام بتاريخ الجرد عند الحفظ، ويظهر الفرق قبل الإرسال للمدير العام.'));
  m.foot.append(h('button', { class: 'btn primary', onclick: async () => {
    const denominations = Object.fromEntries(ins.filter((x) => Number(x.i.value)).map((x) => [String(x.d), Number(x.i.value)]));
    const s = sc ? sc.value : existing.scope;
    const p = { id: existing?.id || null, scope: s, pool_id: pool, count_date: date.value, denominations, coins: coins.value || 0, note: note.value,
      account_id: s === 'box' ? boxSel.value : null, adj_account_id: s === 'box' ? (adjSel.value || null) : null };
    const id = await run(() => R('count_save', { p }), 'حُفظ الجرد');
    if (id) { m.close(); done?.(); openCount(id, done); }
  } }, 'حفظ'), h('button', { class: 'btn', onclick: m.close }, 'رجوع'));
}

function countBody(k) {
  const brk = k.breakdown || null;
  return h('div', { class: 'pl-count' },
    h('div', { class: 'pl-cu-head' }, h('div', {}, h('b', { class: 'pl-name' }, `محضر جرد — ${k.place}`), h('div', { class: 'help' }, bd(`جرد رقم ${k.count_no} · ${fmt.date(k.count_date)}${k.company ? ' · ' + k.company : ''}`))),
      badge(COUNTS, k.state)),
    h('table', { class: 'grid report' }, h('thead', {}, h('tr', {}, h('th', {}, 'الفئة'), h('th', {}, 'العدد'), h('th', {}, 'المبلغ'))),
      h('tbody', {}, Object.entries(k.denominations || {}).sort((a, b) => Number(b[0]) - Number(a[0])).map(([d, n]) => h('tr', {}, h('td', {}, d), h('td', { class: 'num' }, String(n)), h('td', { class: 'num' }, num(Number(d) * Number(n))))),
        Number(k.coins) ? h('tr', {}, h('td', {}, 'هللات وكسور'), h('td', {}), h('td', { class: 'num' }, num(k.coins))) : null),
      h('tfoot', {}, h('tr', {}, h('td', { colspan: 2 }, 'المعدود فعلًا'), h('td', { class: 'num' }, num(k.counted))))),
    h('table', { class: 'pl-v-table pl-count-sum' }, h('tbody', {},
      h('tr', {}, h('th', {}, 'الرصيد الدفتري في تاريخ الجرد'), h('td', { class: 'num' }, num(k.book))),
      brk ? [h('tr', { class: 'pl-sub' }, h('th', {}, 'للعلم: عهد لدى الموظفين (خارج الصندوق)'), h('td', { class: 'num' }, num(brk.custodies))),
            h('tr', { class: 'pl-sub' }, h('th', {}, 'للعلم: مصروفات بانتظار التصفية'), h('td', { class: 'num' }, num(brk.unsettled))),
            (brk.shares || []).map((s) => h('tr', { class: 'pl-sub' }, h('th', {}, 'حصة ' + s.company), h('td', { class: 'num' }, num(s.share))))] : null,
      h('tr', { class: Number(k.difference) ? 'pl-rej' : '' }, h('th', {}, Number(k.difference) < 0 ? 'العجز' : Number(k.difference) > 0 ? 'الزيادة' : 'الفرق'), h('td', { class: 'num' }, h('b', {}, num(Math.abs(Number(k.difference)))))),
      k.adj_account ? h('tr', {}, h('th', {}, 'حساب العجز والزيادة'), h('td', {}, k.adj_account)) : null,
      k.note ? h('tr', {}, h('th', {}, 'ملاحظة'), h('td', {}, k.note)) : null,
      k.decision_note ? h('tr', {}, h('th', {}, 'ملاحظة المدير العام'), h('td', {}, k.decision_note)) : null,
      h('tr', {}, h('th', {}, 'القائم بالجرد'), h('td', {}, k.counted_by_name || '')),
      k.decided_by_name ? h('tr', {}, h('th', {}, 'اعتمده'), h('td', {}, bd(`${k.decided_by_name} — ${fmt.datetime(k.decided_at)}`))) : null)));
}

export async function openCount(id, done) {
  const k = await run(() => R('count_detail', { p_id: id }));
  if (!k) return;
  const m = modal({ title: `جرد ${k.place}`, size: '' });
  const body = countBody(k);
  put(m.body, body, k.adjustment ? h('div', { class: 'notice' }, k.adjustment.kind === 'pool_expense' ? 'سُجّل الفرق مصروفًا بانتظار التصفية في الصندوق المجمع.' : 'سُجّل الفرق قيدًا مقترحًا بانتظار المحاسب (القيود المقترحة).') : null);
  m.foot.append(h('button', { class: 'btn', onclick: () => printDoc(body, { title: '', companies: k.company_id ? [k.company_id] : k.place, period: fmt.date(k.count_date), signs: ['القائم بالجرد', 'المدير العام'], docTitle: `جرد ${k.place} ${k.count_no}` }) }, 'طباعة المحضر'));
  if (k.can_edit) {
    m.foot.append(h('button', { class: 'btn', onclick: async () => { m.close(); const fd = k.pool_id ? await formData(k.pool_id) : null; countDialog({ existing: k, pool: k.pool_id, fd }, done); } }, 'تعديل'),
      h('button', { class: 'btn primary', onclick: async () => { if (await run(() => R('count_submit', { p_id: id }), 'أُرسل للمدير العام')) { m.close(); done?.(); } } }, 'إرسال للمدير العام'),
      h('button', { class: 'btn danger', onclick: async () => { const why = await askReason('إلغاء الجرد'); if (!why) return; if (await run(() => R('count_cancel', { p_id: id, p_reason: why }), 'أُلغي')) { m.close(); done?.(); } } }, 'إلغاء'));
  }
  if (k.can_decide) {
    m.foot.append(h('button', { class: 'btn primary', onclick: async () => {
      if (!await confirmDialog(Number(k.difference) ? `اعتماد الجرد وتسجيل ${Number(k.difference) < 0 ? 'العجز' : 'الزيادة'} ${num(Math.abs(k.difference))}؟` : 'اعتماد الجرد؟', { ok: 'اعتماد' })) return;
      if (await run(() => R('count_decide', { p_id: id, p_action: 'approve' }), 'اعتُمد')) { m.close(); done?.(); }
    } }, 'اعتماد'), h('button', { class: 'btn', onclick: async () => {
      const note = await askReason('ملاحظتك', { ok: 'إعادة للتعديل' }); if (!note) return;
      if (await run(() => R('count_decide', { p_id: id, p_action: 'return', p_note: note }), 'أُعيد')) { m.close(); done?.(); }
    } }, 'إعادة للتعديل'));
  }
  m.foot.append(h('span', { class: 'spacer' }), h('button', { class: 'btn', onclick: m.close }, 'إغلاق'));
}

export async function renderCounts(el) {
  const list = await poolList(true).catch(() => []);
  const P = currentPool(list);
  const fd = P ? await formData(P.id) : null;
  const out = h('div');
  const draw = async () => {
    const [pc, bc] = await Promise.all([P ? R('count_list', { p_scope: 'pool', p_pool: P.id }) : [], R('count_list', { p_scope: 'box', p_companies: state.companies().map((c) => c.id) })]);
    const tr = [...pc, ...bc].sort((a, b) => String(b.count_date).localeCompare(String(a.count_date))).map((k) => h('tr', { class: 'clickable', onclick: () => openCount(k.id, draw) },
      h('td', {}, fmt.date(k.count_date)), h('td', {}, k.place), h('td', {}, String(k.count_no)), h('td', { class: 'num' }, num(k.counted)), h('td', { class: 'num' }, num(k.book)),
      h('td', { class: 'num' + (Number(k.difference) < 0 ? ' neg' : '') }, num(k.difference)), h('td', {}, badge(COUNTS, k.state)), h('td', { class: 'help' }, k.counted_by || '')));
    put(out, h('div', { class: 'card' }, grid(['التاريخ', 'الصندوق', 'الرقم', 'المعدود', 'الدفتري', 'الفرق', 'الحالة', 'القائم بالجرد'], tr, { empty: 'لا توجد جرودات' })));
  };
  put(el, h('div', { class: 'card', style: { marginBottom: '12px' } }, h('div', { class: 'toolbar' }, h('span', { class: 'help' }, 'جرد نقدي بالفئات يعتمده المدير العام، وفرقه يُسجَّل بعد الاعتماد'), h('div', { class: 'grow' }),
    h('button', { class: 'btn primary', onclick: () => countDialog({ scope: P ? 'pool' : 'box', pool: P?.id, fd }, draw) }, 'جرد جديد'))), out);
  draw();
}

// ---------------------------------------------------------------------
// طباعة كشف المجمع وحصة شركة
// ---------------------------------------------------------------------
function printPool(P, fd, ov, rows, cus, sets, from, to) {
  const cos = fd.members.map((m) => m.company);
  const body = h('div', {},
    h('table', { class: 'grid report' }, h('tbody', {},
      h('tr', {}, h('th', {}, 'نقد في الصندوق'), h('td', { class: 'num' }, num(ov.cash)), h('th', {}, 'عهد لدى الموظفين'), h('td', { class: 'num' }, num(ov.custodies))),
      h('tr', {}, h('th', {}, 'مصروفات بانتظار التصفية'), h('td', { class: 'num' }, num(ov.unsettled)), h('th', {}, 'إجمالي الصندوق'), h('td', { class: 'num' }, h('b', {}, num(ov.total)))))),
    h('h4', {}, 'حصص الشركات'),
    h('table', { class: 'grid report' }, h('thead', {}, h('tr', {}, ['الشركة', 'مولت', 'رُدّ لها', 'تحمّلت', 'حصتها', 'في الدفاتر'].map((x) => h('th', {}, x)))),
      h('tbody', {}, (ov.members || []).map((m) => h('tr', {}, h('td', {}, m.company), h('td', { class: 'num' }, num(m.funded)), h('td', { class: 'num' }, num(m.returned)), h('td', { class: 'num' }, num(m.settled)), h('td', { class: 'num' }, num(m.share)), h('td', { class: 'num' }, num(m.gl)))))),
    h('h4', {}, `حركة النقد من ${from} إلى ${to}`), cashTable(rows, P, fd, () => {}),
    h('h4', {}, 'العهد المفتوحة'), custodyTable(cus, P, fd, () => {}),
    h('h4', {}, 'التصفيات'), settlementTable(sets.slice(0, 20), fd, () => {}));
  printDoc(body, { title: 'كشف حساب', companies: P.name, period: `حتى ${today()}`, signs: ['المحاسب', 'المدير العام'], docTitle: `كشف ${P.name} ${to}` });
  void cos;
}

async function shareReport(pool, company, asOf) {
  const d = await run(() => R('pool_company_share', { p_pool: pool, p_company: company, p_as_of: asOf }));
  if (!d) return;
  const m = modal({ title: `حصة ${d.company} في الصندوق المجمع في ${asOf}`, size: '' });
  const body = h('div', {},
    h('p', {}, `الحساب في الدفاتر: ${d.account} — رصيده ${num(d.gl)} — حسب سجل المجمع ${num(d.share)}`),
    grid(['التاريخ', 'البيان', 'القيد', 'المبلغ'], (d.lines || []).map((l) => h('tr', {}, h('td', {}, fmt.date(l.date)), h('td', {}, l.description), h('td', {}, l.ref), h('td', { class: 'num' }, num(l.amount)))),
      { foot: h('tr', {}, h('td', { colspan: 3 }, 'الرصيد'), h('td', { class: 'num' }, num(d.share))) }),
    h('p', { class: 'help' }, `محتوى الصندوق كله في التاريخ: نقد ${num(d.breakdown.cash)} + عهد ${num(d.breakdown.custodies)} + بانتظار التصفية ${num(d.breakdown.unsettled)}.`));
  put(m.body, body);
  m.foot.append(h('button', { class: 'btn primary', onclick: () => printDoc(body, { title: `حصة ${d.company} في الصندوق المجمع`, period: `في ${asOf}`, companies: [company], signs: ['المحاسب', 'المدير العام'] }) }, 'طباعة'),
    h('button', { class: 'btn', onclick: m.close }, 'إغلاق'));
}
