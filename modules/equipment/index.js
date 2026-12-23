// قسم المعدات — المرحلة (أ) (ملاحظة 31) والمرحلة (ب) (الإصدار 1.19.0)
//   التشغيل: التايم شيت الشهري، عقود تأجير المعدات للعملاء، لوحة الأسطول
//   التقارير: قائمة دخل القسم، ملف المعدة، المطالبة الداخلية للمشاريع (الإصدار 1.20.0)
//   الأصول: الإهلاك وبيانات الأصول، الإهلاك المتوقع
//   القاعدة: السطر الذي عليه مشروع يُحسب على المشروع، والذي عليه معدة فقط يُحسب على القسم،
//   والذي عليه الاثنان على المشروع ويظهر للمعدة للعلم. التحميل الداخلي (التايم شيت) عرض في التقارير فقط بلا قيود.
//   المعدات المستأجرة من مورد: تُحمَّل على المشروع مباشرة من القيود، أو تُعاد إلى عميل بعقد تأجير (إعادة تأجير).
import { core, acc, rpc } from '../../shared/sb.js';
import { h, fmt, modal, toast, confirmDialog, askReason } from '../../shared/ui.js';
import { state } from '../../shared/state.js';
import { combo } from '../../shared/combo.js';
import { hbars } from '../../shared/charts.js';
import { companySelect, today, loadLookups } from '../accounting/lookups.js';
import { frame, N, neg, printReport, printLetterhead } from '../accounting/reports.js';
import { amountInWords } from '../accounting/print.js';
import { openEntry } from '../accounting/register.js';

const UNITS = [['hour', 'ساعة'], ['day', 'يوم'], ['month', 'شهر']];
const unitName = (u) => (UNITS.find((x) => x[0] === u) || ['', ''])[1];
const opt = (x) => ({ id: x.id, code: x.code || '', name: x.name, label: `${x.code ? x.code + ' — ' : ''}${x.name}`, row: x });
const num = (v) => { const n = Number(String(v ?? '').replace(/,/g, '').trim()); return isFinite(n) ? n : 0; };
const blankNum = (v) => String(v ?? '').trim() === '';
const r2 = (n) => Math.round(n * 100) / 100;
const ym = (d) => d.slice(0, 7);
const monthStart = (m) => m + '-01';
const monthEnd = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const daysIn = (m) => Number(monthEnd(m).slice(8, 10));
const prevMonth = (m) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 2, 1)); return d.toISOString().slice(0, 7); };
const companiesArg = () => (state.allCompaniesSelected() ? null : state.selectedCompanies);
const ZERO = (v) => (Number(v) ? N(v) : '');
const pct = (v) => (v === null || v === undefined ? '' : `${Math.round(Number(v) * 100)}%`);
const singleCompany = () => (state.selectedCompanies.length === 1 ? state.selectedCompanies[0] : (state.selectedCompanies[0] || state.companies()[0]?.id));

// =====================================================================
// التايم شيت الشهري
// =====================================================================
function renderTimesheet(el) {
  const canEdit = state.can('equipment', 2);
  const monthIn = h('input', { class: 'input', type: 'month', value: ym(today()), style: { width: 'auto' } });
  const out = h('div');
  const saveBtn = h('button', { class: 'btn primary', disabled: !canEdit, onclick: () => save() }, 'حفظ');
  const addBtn = h('button', { class: 'btn', disabled: !canEdit, onclick: () => { rows.push(blank()); draw(); } }, '+ سطر');
  const copyBtn = h('button', { class: 'btn', disabled: !canEdit, onclick: () => copyPrev(), title: 'المعدات والمشاريع والأسعار نفسها من الشهر السابق، بلا أيام ولا ساعات' }, 'نسخ من الشهر السابق');
  const refBtn = h('button', { class: 'btn', disabled: !canEdit, onclick: () => fromReports(), title: 'إضافة المعدات المسجلة في التقارير اليومية للمشاريع بساعاتها' }, 'إضافة من التقارير اليومية');
  el.replaceChildren(
    h('div', { class: 'card', style: { marginBottom: '12px' } },
      h('div', { class: 'toolbar' }, h('label', {}, 'الشهر '), monthIn, h('div', { class: 'grow' }), addBtn, copyBtn, refBtn, saveBtn),
      h('p', { class: 'help', style: { margin: '8px 0 0' } },
        'لكل معدة مملوكة عملت على مشروع: أيام وجودها في الموقع، وأيام العطل منها، والساعات، والسعر الداخلي. تظهر التكلفة على المشروع في التقارير (بلا قيود). ',
        'أيام العطل لا يدفعها المشروع: الكمية باليوم = الأيام − العطل، وبالشهر = (الأيام − العطل) ÷ أيام الشهر. ',
        '«بفاتورة» = عليها فاتورة فعلية بين الشركات، فلا تحميل داخلي. «السائق على المعدة» = تُنقل تكلفته من المشروع إلى المعدة. ',
        'المعدات المستأجرة من مورد ليست هنا — تُحمَّل على المشروع من القيود.')),
    out);

  let lk = null; let rows = []; let month = monthIn.value;
  const blank = () => ({ equipment_id: null, project_id: null, company_id: null, days: '', breakdown_days: '', hours: '', unit: 'hour', rate: '', billed: false, driver_on_equipment: false, driver_cost: '', notes: '', _dirty: true });
  const workDays = (r) => Math.max(num(r.days) - num(r.breakdown_days), 0);
  const qtyOf = (r) => (r.unit === 'hour' ? num(r.hours) : r.unit === 'day' ? workDays(r) : (num(r.days) > 0 ? Math.round(workDays(r) / daysIn(month) * 10000) / 10000 : 1));
  const costOf = (r) => r2(qtyOf(r) * num(r.rate));

  async function load() {
    month = monthIn.value || ym(today());
    out.replaceChildren(h('div', { class: 'empty' }, 'جارٍ التحميل…'));
    try {
      const [eq, pj, pc, ts, rates, refs] = await Promise.all([
        core.from('equipment').select('id, code, name, kind, company_id, lifecycle').eq('ownership', 'owned').neq('status', 'cancelled').order('code'),
        core.from('projects').select('id, code, name, lead_company_id').neq('status', 'cancelled').order('code'),
        core.from('project_companies').select('project_id, company_id').eq('status', 'active'),
        core.from('equipment_timesheets').select('*').eq('month', monthStart(month)).eq('status', 'active').order('created_at'),
        rpc('equipment_rates', { p_date: monthEnd(month) }).catch(() => []),
        rpc('equipment_report_hours', { p_month: monthStart(month) }).catch(() => [])]);
      for (const r of [eq, pj, pc, ts]) if (r.error) throw new Error(r.error.message);
      lk = {
        eq: eq.data.map(opt), eqById: new Map(eq.data.map((x) => [x.id, x])),
        pj: pj.data.map(opt), pjById: new Map(pj.data.map((x) => [x.id, x])),
        pc: pc.data.reduce((m, x) => { (m.get(x.project_id) || m.set(x.project_id, []).get(x.project_id)).push(x.company_id); return m; }, new Map()),
        rates: new Map((rates || []).map((x) => [x.equipment_id, x])),
        refs: refs || [],
      };
      rows = ts.data.map((t) => ({ ...t, days: String(Number(t.days) || ''), breakdown_days: Number(t.breakdown_days) ? String(Number(t.breakdown_days)) : '',
        hours: String(Number(t.hours) || ''), rate: String(Number(t.rate)), driver_cost: Number(t.driver_cost) ? String(Number(t.driver_cost)) : '', notes: t.notes || '', _dirty: false }));
      draw();
    } catch (e) { out.replaceChildren(h('div', { class: 'notice bad' }, e.message)); }
  }

  const refOf = (r) => lk.refs.find((x) => x.project_id === r.project_id && x.equipment_id === r.equipment_id);

  const footRow = h('tr');
  const projBox = h('div');
  // المجاميع وملخص المشاريع فقط (بلا إعادة رسم الجدول حتى لا يضيع موضع الكتابة)
  function totals() {
    const t = rows.reduce((s, r) => { s.h += num(r.hours); s.d += num(r.days); s.b += num(r.breakdown_days); if (!r.billed) s.c += costOf(r); s.v += r.driver_on_equipment ? num(r.driver_cost) : 0; return s; }, { h: 0, d: 0, b: 0, c: 0, v: 0 });
    footRow.replaceChildren(h('td', { colspan: 3 }, `${rows.length} سطر`), h('td', { class: 'num' }, ZERO(t.d)), h('td', { class: 'num' }, ZERO(t.b)), h('td', { class: 'num' }, ZERO(t.h)), h('td', { colspan: 3 }),
      h('td', { class: 'num' }, N(t.c)), h('td', { colspan: 2 }), h('td', { class: 'num' }, ZERO(t.v)), h('td', { colspan: 2 }));
    const perProject = new Map();
    for (const r of rows) if (r.project_id && !r.billed) perProject.set(r.project_id, (perProject.get(r.project_id) || 0) + costOf(r) - (r.driver_on_equipment ? num(r.driver_cost) : 0));
    projBox.replaceChildren(perProject.size ? h('div', { class: 'card', style: { marginTop: '12px' } },
      h('div', { class: 'toolbar' }, h('strong', {}, 'على المشاريع هذا الشهر'), h('span', { class: 'help' }, 'تكلفة المعدات المملوكة ناقص السائق المنقول إلى المعدة — تظهر في ربحية المشاريع')),
      h('table', { class: 'grid report' }, h('tbody', {}, [...perProject].map(([p, v]) => h('tr', { style: { cursor: 'default' } },
        h('td', {}, lk.pjById.get(p) ? `${lk.pjById.get(p).code} — ${lk.pjById.get(p).name}` : ''), h('td', { class: 'num' }, N(v))))))) : '');
  }

  function draw() {
    const trs = rows.map((r, i) => line(r, i));
    out.replaceChildren(
      h('div', { class: 'card', style: { overflowX: 'auto' } },
        h('table', { class: 'grid je-grid eq-ts' },
          h('thead', {}, h('tr', {}, ['المعدة', 'المشروع', 'الشركة المتحمّلة', 'أيام', 'أيام العطل', 'ساعات', 'التقارير اليومية', 'الوحدة', 'السعر الداخلي', 'التكلفة', 'بفاتورة', 'السائق على المعدة', 'تكلفة السائق', 'ملاحظات', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, trs.length ? trs : h('tr', {}, h('td', { colspan: 15, class: 'empty' }, `لا يوجد تايم شيت لشهر ${month} — أضف سطرًا، أو انسخ من الشهر السابق، أو أضف من التقارير اليومية`))),
          h('tfoot', {}, footRow))),
      projBox);
    totals();
  }

  function line(r, i) {
    const tr = h('tr', { class: r._dirty ? 'dirty' : '' });
    const mark = () => { r._dirty = true; tr.classList.add('dirty'); };
    const eqP = combo({ options: lk.eq, listKey: 'eq-ts', value: r.equipment_id, placeholder: 'المعدة', disabled: !canEdit });
    const pjP = combo({ options: lk.pj, listKey: 'pj-ts', value: r.project_id, placeholder: 'المشروع', disabled: !canEdit });
    const coSel = h('select', { class: 'input cell-input', disabled: !canEdit });
    const fillCo = () => {
      const list = (r.project_id && lk.pc.get(r.project_id)) || [];
      const lead = lk.pjById.get(r.project_id)?.lead_company_id;
      if (!list.includes(r.company_id)) r.company_id = list.includes(lead) ? lead : list[0] || null;
      coSel.replaceChildren(...list.map((c) => h('option', { value: c, selected: c === r.company_id }, state.companyName(c) || '—')));
    };
    fillCo();
    const inp = (k, ph = '') => { const x = h('input', { class: 'input cell-input num', inputmode: 'decimal', value: r[k] ?? '', placeholder: ph, disabled: !canEdit, 'data-f': k });
      x.addEventListener('input', () => { r[k] = x.value; mark(); refresh(); totals(); }); return x; };
    const days = inp('days'), brk = inp('breakdown_days'), hours = inp('hours'), rate = inp('rate'), dcost = inp('driver_cost');
    const unit = h('select', { class: 'input cell-input', disabled: !canEdit }, UNITS.map(([k, t]) => h('option', { value: k, selected: r.unit === k }, t)));
    const billed = h('input', { type: 'checkbox', checked: !!r.billed, disabled: !canEdit });
    const drv = h('input', { type: 'checkbox', checked: !!r.driver_on_equipment, disabled: !canEdit });
    const note = h('input', { class: 'input cell-input', value: r.notes || '', disabled: !canEdit });
    const cost = h('td', { class: 'num' });
    const ref = h('td', { class: 'num muted' });
    const refresh = () => {
      cost.textContent = r.billed ? 'بفاتورة' : N(costOf(r));
      cost.title = r.billed ? 'عليها فاتورة بين الشركات — لا تحميل داخلي' : `${qtyOf(r)} ${unitName(r.unit)} × ${N(num(r.rate))}`;
      dcost.disabled = !canEdit || !r.driver_on_equipment;
      brk.classList.toggle('warnbox', num(r.breakdown_days) > num(r.days));
      const x = r.project_id && r.equipment_id ? refOf(r) : null;
      ref.textContent = x ? `${N(x.hours)} س / ${x.days} يوم` : '';
      ref.title = x ? 'مجموع ساعات المعدة في التقارير اليومية للمشروع نفسه في الشهر — للمراجعة' : '';
      ref.classList.toggle('warnbox', !!x && num(r.hours) > 0 && Math.abs(num(x.hours) - num(r.hours)) > 0.5);
      if (!rate.value && r.equipment_id) { const d = lk.rates.get(r.equipment_id); rate.placeholder = d ? N(d.amount) : 'لا يوجد سعر'; }
    };
    eqP.el.addEventListener('change', () => setTimeout(() => {
      r.equipment_id = eqP.id; mark();
      const d = lk.rates.get(r.equipment_id);
      if (d && !num(r.rate)) { r.rate = String(Number(d.amount)); rate.value = r.rate; r.unit = d.unit; unit.value = d.unit; }
      refresh(); totals();
    }, 0));
    pjP.el.addEventListener('change', () => setTimeout(() => { r.project_id = pjP.id; mark(); fillCo(); refresh(); totals(); }, 0));
    coSel.addEventListener('change', () => { r.company_id = coSel.value; mark(); });
    unit.addEventListener('change', () => { r.unit = unit.value; mark(); refresh(); totals(); });
    billed.addEventListener('change', () => { r.billed = billed.checked; mark(); refresh(); totals(); });
    drv.addEventListener('change', () => { r.driver_on_equipment = drv.checked; if (!drv.checked) { r.driver_cost = ''; dcost.value = ''; } mark(); refresh(); totals(); });
    note.addEventListener('input', () => { r.notes = note.value; mark(); });
    const del = h('button', { class: 'btn ghost sm', title: 'حذف السطر', disabled: !canEdit, tabindex: -1, onclick: async () => {
      if (r.id) {
        if (!await confirmDialog('حذف السطر من التايم شيت؟ (يُسجَّل في سجل التغييرات)', { ok: 'حذف', danger: true })) return;
        try { await rpc('cancel_equipment_timesheet', { p_id: r.id, p_reason: null }); } catch (e) { toast(e.message, 'bad'); return; }
      }
      rows.splice(i, 1); draw();
    } }, '×');
    refresh();
    tr.append(
      h('td', { style: { minWidth: '190px' } }, eqP.el), h('td', { style: { minWidth: '190px' } }, pjP.el), h('td', {}, coSel),
      h('td', { style: { width: '70px' } }, days), h('td', { style: { width: '70px' } }, brk), h('td', { style: { width: '80px' } }, hours), ref,
      h('td', {}, unit), h('td', { style: { width: '100px' } }, rate), cost, h('td', { style: { textAlign: 'center' } }, billed),
      h('td', { style: { textAlign: 'center' } }, drv), h('td', { style: { width: '100px' } }, dcost), h('td', { style: { minWidth: '140px' } }, note), h('td', {}, del));
    return tr;
  }

  async function save() {
    const dirty = rows.filter((r) => r._dirty);
    if (!dirty.length) { toast('لا توجد تعديلات', ''); return; }
    saveBtn.disabled = true;
    const errs = [];
    for (const r of dirty) {
      if (!r.equipment_id && !r.project_id && !num(r.hours) && !num(r.days)) continue;   // سطر فارغ
      try {
        const id = await rpc('save_equipment_timesheet', { p: {
          id: r.id || null, month: monthStart(month), equipment_id: r.equipment_id, project_id: r.project_id, company_id: r.company_id,
          days: num(r.days), breakdown_days: num(r.breakdown_days), hours: num(r.hours), unit: r.unit, rate: r.rate === '' ? (lk.rates.get(r.equipment_id)?.amount ?? null) : num(r.rate),
          billed: !!r.billed, driver_on_equipment: !!r.driver_on_equipment, driver_cost: num(r.driver_cost), notes: r.notes || null } });
        r.id = id; r._dirty = false;
      } catch (e) { errs.push(e.message); }
    }
    saveBtn.disabled = !canEdit;
    if (errs.length) toast(errs.slice(0, 3).join(' • '), 'bad'); else toast('حُفظ التايم شيت', 'ok');
    await load();
  }

  async function copyPrev() {
    const pm = prevMonth(month);
    const { data, error } = await core.from('equipment_timesheets').select('*').eq('month', monthStart(pm)).eq('status', 'active');
    if (error) { toast(error.message, 'bad'); return; }
    const have = new Set(rows.map((r) => r.equipment_id + '|' + r.project_id));
    const add = (data || []).filter((t) => !have.has(t.equipment_id + '|' + t.project_id));
    if (!add.length) { toast(`لا توجد أسطر جديدة في ${pm}`, ''); return; }
    for (const t of add) rows.push({ ...blank(), equipment_id: t.equipment_id, project_id: t.project_id, company_id: t.company_id, unit: t.unit, rate: String(Number(t.rate)),
      billed: t.billed, driver_on_equipment: t.driver_on_equipment, driver_cost: Number(t.driver_cost) ? String(Number(t.driver_cost)) : '' });
    draw(); toast(`أُضيف ${add.length} سطر من ${pm} — اكتب الأيام والساعات ثم احفظ`, 'ok');
  }

  function fromReports() {
    const have = new Set(rows.map((r) => r.equipment_id + '|' + r.project_id));
    const add = lk.refs.filter((x) => lk.eqById.has(x.equipment_id) && !have.has(x.equipment_id + '|' + x.project_id));
    if (!add.length) { toast('لا توجد معدات مملوكة في التقارير اليومية للشهر غير الموجودة في الجدول', ''); return; }
    for (const x of add) {
      const d = lk.rates.get(x.equipment_id);
      rows.push({ ...blank(), equipment_id: x.equipment_id, project_id: x.project_id, days: String(x.days), hours: String(Number(x.hours)),
        unit: d?.unit || 'hour', rate: d ? String(Number(d.amount)) : '' });
    }
    draw(); toast(`أُضيف ${add.length} سطر من التقارير اليومية — راجعها ثم احفظ`, 'ok');
  }

  monthIn.addEventListener('change', () => {
    if (rows.some((r) => r._dirty) && !window.confirm('توجد تعديلات غير محفوظة — تغيير الشهر؟')) { monthIn.value = month; return; }
    load();
  });
  load();
}

// =====================================================================
// عقود تأجير المعدات للعملاء: الاستخدام الشهري ومسودة فاتورة كل عميل
// =====================================================================
function renderRentals(el) {
  let co = singleCompany();
  const coSel = companySelect((v) => { co = v; load(); });
  const monthIn = h('input', { class: 'input', type: 'month', value: ym(today()), style: { width: 'auto' } });
  monthIn.addEventListener('change', () => {
    if (usage.some((u) => u._dirty) && !window.confirm('توجد تعديلات غير محفوظة — تغيير الشهر؟')) { monthIn.value = month; return; }
    load();
  });
  const canEdit = state.can('equipment', 2);
  const canBill = state.can('accounting', 2);
  const newBtn = h('button', { class: 'btn', disabled: !canEdit, onclick: () => editor(null) }, '+ عقد تأجير');
  const saveBtn = h('button', { class: 'btn primary', disabled: !canEdit, onclick: () => saveUsage() }, 'حفظ الاستخدام');
  const kpis = h('div'); const usageBox = h('div'); const listBox = h('div');
  el.replaceChildren(
    h('div', { class: 'card', style: { marginBottom: '12px' } },
      h('div', { class: 'toolbar' }, h('label', {}, 'الشركة '), coSel, h('label', {}, 'الشهر '), monthIn, h('div', { class: 'grow' }), newBtn, saveBtn),
      h('p', { class: 'help', style: { margin: '8px 0 0' } },
        'تأجير مستقل لعميل خارج عقود المشاريع: المعدة مملوكة، أو مستأجرة من مورد (إعادة تأجير). الإيراد للقسم، وإيجار المورد عن المعدة المستأجرة مصروف على القسم (سطر عليه المعدة بلا مشروع). ',
        'كل شهر: سجّل الأيام (فارغة = أيام العقد في الشهر) وأيام العطل أو الساعات، ثم «مسودة فاتورة الشهر» لكل عميل. تُرسل المسودة للعميل، وتُحوَّل إلى فاتورة برقم المنارة من «المحاسبة ← مسودات الفواتير».')),
    kpis, usageBox, listBox);

  let month = monthIn.value; let rentals = []; let usage = []; let lk = null; let unbilledAll = [];

  async function load() {
    month = monthIn.value || ym(today());
    usageBox.replaceChildren(h('div', { class: 'empty' }, 'جارٍ التحميل…')); listBox.replaceChildren(); kpis.replaceChildren();
    try {
      const [rs, us, ub, l] = await Promise.all([
        core.from('v_equipment_rentals').select('*').eq('company_id', co).order('start_date', { ascending: false }),
        core.from('v_equipment_rental_usage').select('*').eq('company_id', co).eq('month', monthStart(month)),
        core.from('v_equipment_rental_usage').select('id, month, amount, party_name, billed').eq('company_id', co).eq('billed', false).gt('amount', 0),
        loadLookups(co)]);
      for (const r of [rs, us, ub]) if (r.error) throw new Error(r.error.message);
      rentals = rs.data || []; lk = l; unbilledAll = ub.data || [];
      const m0 = monthStart(month), m1 = monthEnd(month);
      const inMonth = rentals.filter((r) => r.start_date <= m1 && (!r.end_date || r.end_date >= m0));
      const byRental = new Map((us.data || []).map((u) => [u.rental_id, u]));
      usage = inMonth.map((r) => {
        const u = byRental.get(r.id);
        const cov = Math.round((Date.parse(r.end_date && r.end_date < m1 ? r.end_date : m1) - Date.parse(r.start_date > m0 ? r.start_date : m0)) / 864e5) + 1;
        return { r, u, cov, days: u ? String(Number(u.days)) : '', breakdown_days: u && Number(u.breakdown_days) ? String(Number(u.breakdown_days)) : '',
          hours: u && Number(u.hours) ? String(Number(u.hours)) : '', notes: u?.notes || '', _dirty: false };
      });
      draw();
    } catch (e) { usageBox.replaceChildren(h('div', { class: 'notice bad' }, e.message)); }
  }

  const qtyOf = (x) => {
    const d = blankNum(x.days) ? x.cov : num(x.days); const w = Math.max(d - num(x.breakdown_days), 0);
    return x.r.unit === 'hour' ? num(x.hours) : x.r.unit === 'day' ? w : Math.round(w / daysIn(month) * 10000) / 10000;
  };
  const amountOf = (x) => (x.u && !x._dirty ? Number(x.u.amount) : r2(qtyOf(x) * Number(x.r.rate)));

  function draw() {
    const unb = unbilledAll.reduce((s, x) => s + Number(x.amount), 0);
    const monthTot = usage.reduce((s, x) => s + amountOf(x), 0);
    kpis.replaceChildren(h('div', { class: 'kpis' },
      h('div', { class: 'kpi main' }, h('small', {}, `إيجار شهر ${month}`), h('b', {}, N(monthTot)), h('span', {}, `${usage.length} عقد في الشهر`)),
      h('div', { class: 'kpi' }, h('small', {}, 'غير مفوتر (كل الشهور)'), h('b', { class: unb > 0 ? 'bad' : '' }, N(unb)),
        h('span', {}, unb > 0 ? [...new Set(unbilledAll.map((x) => x.month.slice(0, 7)))].sort().join('، ') : 'لا يوجد')),
      h('div', { class: 'kpi' }, h('small', {}, 'العقود السارية اليوم'), h('b', {}, String(rentals.filter((r) => r.is_current).length)))));

    // الاستخدام الشهري مجمّعًا بالعميل
    const groups = new Map();
    for (const x of usage) { if (!groups.has(x.r.party_id)) groups.set(x.r.party_id, []); groups.get(x.r.party_id).push(x); }
    const body = [];
    for (const [party, list] of groups) {
      const unbilled = list.filter((x) => x.u && !x.u.billed && Number(x.u.amount) > 0 && !x._dirty);
      const billBtn = h('button', { class: 'btn sm', disabled: !canBill || !unbilled.length, onclick: () => bill(party, list[0].r.party_name),
        title: unbilled.length ? 'مسودة فاتورة واحدة بكل الاستخدام غير المفوتر لهذا العميل في الشهر' : 'لا يوجد استخدام محفوظ غير مفوتر' }, 'مسودة فاتورة الشهر');
      body.push(h('tr', { class: 'group', style: { cursor: 'default' } }, h('td', { colspan: 9 }, list[0].r.party_name),
        h('td', { class: 'num' }, N(list.reduce((s, x) => s + amountOf(x), 0))), h('td', { colspan: 3 }, billBtn)));
      list.forEach((x) => body.push(usageRow(x)));
    }
    usageBox.replaceChildren(h('div', { class: 'card', style: { overflowX: 'auto', marginBottom: '12px' } },
      h('div', { class: 'toolbar' }, h('strong', {}, `الاستخدام الشهري — ${month}`)),
      h('table', { class: 'grid je-grid eq-ru' },
        h('thead', {}, h('tr', {}, ['العقد', 'المعدة', 'الوحدة', 'السعر', 'أيام', 'أيام العطل', 'ساعات', 'الكمية', '', 'المبلغ', 'الفوترة', 'ملاحظات', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, body.length ? body : h('tr', {}, h('td', { colspan: 13, class: 'empty' }, `لا توجد عقود تأجير سارية في ${month} لـ${state.companyName(co)}`))))));

    listBox.replaceChildren(h('div', { class: 'card', style: { overflowX: 'auto' } },
      h('div', { class: 'toolbar' }, h('strong', {}, `عقود التأجير — ${state.companyName(co)}`), h('span', { class: 'help' }, 'اضغط على العقد لتعديله')),
      h('table', { class: 'grid report' },
        h('thead', {}, h('tr', {}, ['العقد', 'العميل', 'المعدة', 'من', 'إلى', 'السعر', 'يشمل', 'حساب الإيراد', 'الحالة'].map((t) => h('th', {}, t)))),
        h('tbody', {}, rentals.length ? rentals.map((r) => h('tr', { onclick: () => editor(r) },
          h('td', { class: 'ltr' }, r.contract_no), h('td', {}, r.party_name),
          h('td', {}, `${r.equipment_code} — ${r.equipment_name}`, r.equipment_ownership === 'rented' ? h('span', { class: 'badge warn', style: { marginInlineStart: '6px' } }, 'إعادة تأجير') : ''),
          h('td', {}, fmt.date(r.start_date)), h('td', {}, r.end_date ? fmt.date(r.end_date) : 'مفتوح'), h('td', { class: 'num' }, `${N(r.rate)} / ${unitName(r.unit)}`),
          h('td', {}, [r.includes_operator ? 'السائق' : '', r.includes_fuel ? 'الوقود' : ''].filter(Boolean).join(' + ') || '—'),
          h('td', {}, r.revenue_code ? `${r.revenue_code} — ${r.revenue_name}` : ''),
          h('td', {}, r.is_current ? h('span', { class: 'badge ok' }, 'ساري') : r.start_date > today() ? h('span', { class: 'badge' }, 'لم يبدأ') : h('span', { class: 'badge' }, 'منتهٍ'))))
          : h('tr', {}, h('td', { colspan: 9, class: 'empty' }, 'لا توجد عقود تأجير — أضف عقدًا من «+ عقد تأجير»'))))));
  }

  function usageRow(x) {
    const billed = !!(x.u && x.u.billed);
    const editable = canEdit && !billed;
    const tr = h('tr', { class: x._dirty ? 'dirty' : '' });
    const qty = h('td', { class: 'num' }); const amt = h('td', { class: 'num' });
    const refresh = () => { qty.textContent = String(qtyOf(x)); amt.textContent = N(amountOf(x)); };
    const inp = (k, ph = '') => { const e = h('input', { class: 'input cell-input num', inputmode: 'decimal', value: x[k] ?? '', placeholder: ph, disabled: !editable, 'data-f': k });
      e.addEventListener('input', () => { x[k] = e.value; x._dirty = true; tr.classList.add('dirty'); refresh(); }); return e; };
    const note = h('input', { class: 'input cell-input', value: x.notes, disabled: !editable });
    note.addEventListener('input', () => { x.notes = note.value; x._dirty = true; tr.classList.add('dirty'); });
    const del = h('button', { class: 'btn ghost sm', title: 'حذف استخدام الشهر', disabled: !editable || !x.u, tabindex: -1, onclick: async () => {
      if (!await confirmDialog('حذف استخدام هذا الشهر للعقد؟', { ok: 'حذف', danger: true })) return;
      try { await rpc('cancel_rental_usage', { p_id: x.u.id, p_reason: null }); load(); } catch (e) { toast(e.message, 'bad'); }
    } }, '×');
    refresh();
    tr.append(h('td', { class: 'ltr' }, x.r.contract_no),
      h('td', {}, `${x.r.equipment_code} — ${x.r.equipment_name}`, x.r.equipment_ownership === 'rented' ? h('small', { class: 'muted' }, ' (مستأجرة)') : ''),
      h('td', {}, unitName(x.r.unit)), h('td', { class: 'num' }, N(x.r.rate)),
      h('td', { style: { width: '70px' } }, inp('days', String(x.cov))), h('td', { style: { width: '70px' } }, inp('breakdown_days')),
      h('td', { style: { width: '80px' } }, inp('hours')), qty, h('td', {}), amt,
      h('td', {}, billed ? h('span', { class: 'badge ok', title: 'فُوتر في المسودة' }, x.u.draft_no) : x.u ? h('span', { class: 'badge warn' }, 'غير مفوتر') : h('span', { class: 'muted' }, 'لم يُسجَّل')),
      h('td', { style: { minWidth: '140px' } }, note), h('td', {}, del));
    return tr;
  }

  async function saveUsage() {
    const dirty = usage.filter((x) => x._dirty);
    if (!dirty.length) { toast('لا توجد تعديلات', ''); return; }
    saveBtn.disabled = true; const errs = [];
    for (const x of dirty) {
      try {
        await rpc('save_rental_usage', { p: { rental_id: x.r.id, month: monthStart(month), days: blankNum(x.days) ? null : num(x.days),
          breakdown_days: num(x.breakdown_days), hours: num(x.hours), notes: x.notes || null } });
      } catch (e) { errs.push(e.message); }
    }
    saveBtn.disabled = !canEdit;
    if (errs.length) toast(errs.slice(0, 3).join(' • '), 'bad'); else toast('حُفظ الاستخدام', 'ok');
    load();
  }

  async function bill(party, name) {
    if (usage.some((x) => x._dirty)) { toast('احفظ الاستخدام أولًا', 'warn'); return; }
    if (!await confirmDialog(`إنشاء مسودة فاتورة شهر ${month} لـ«${name}» بكل استخدامه غير المفوتر؟ تُحوَّل لاحقًا إلى فاتورة برقم المنارة من «مسودات الفواتير».`, { ok: 'إنشاء المسودة' })) return;
    try {
      const r = await rpc('rental_bill', { p_company: co, p_party: party, p_month: monthStart(month) }, 'accounting');
      toast(`أُنشئت المسودة ${r.draft_no} بـ${r.count} بند (${N(r.total)} قبل الضريبة) — تجدها في المحاسبة ← مسودات الفواتير`, 'ok');
      load();
    } catch (e) { toast(e.message, 'bad'); }
  }

  async function editor(r) {
    if (!lk) return;
    const m = modal({ title: r ? `عقد التأجير ${r.contract_no}` : 'عقد تأجير جديد' });
    const { data: eqs, error } = await core.from('equipment').select('id, code, name, kind, ownership, company_id').eq('company_id', co).eq('status', 'active').order('code');
    if (error) { toast(error.message, 'bad'); m.close(); return; }
    const eqOpts = (eqs || []).map((x) => ({ ...opt(x), name: x.name + (x.ownership === 'rented' ? ' (مستأجرة)' : ''), label: `${x.code} — ${x.name}${x.ownership === 'rented' ? ' (مستأجرة)' : ''}` }));
    const revOpts = lk.postable.filter((a) => a.row.account_type === 'revenue' && a.row.equipment_rule !== 'forbidden' && a.row.project_rule !== 'required');
    const editable = canEdit && (!r || state.can('equipment', 3));
    const no = h('input', { class: 'input', value: r?.contract_no || '', disabled: !editable });
    const party = combo({ options: lk.customers, listKey: 'rent-party', value: r?.party_id || null, placeholder: 'العميل', disabled: !editable });
    const eq = combo({ options: eqOpts, listKey: 'rent-eq-' + co, value: r?.equipment_id || null, placeholder: 'المعدة', disabled: !editable });
    const start = h('input', { class: 'input', type: 'date', value: r?.start_date || today(), disabled: !editable });
    const end = h('input', { class: 'input', type: 'date', value: r?.end_date || '', disabled: !editable });
    const unit = h('select', { class: 'input', disabled: !editable }, UNITS.map(([k, t]) => h('option', { value: k, selected: (r?.unit || 'month') === k }, t)));
    const rate = h('input', { class: 'input num', inputmode: 'decimal', value: r ? String(Number(r.rate)) : '', disabled: !editable });
    const op = h('input', { type: 'checkbox', checked: !!r?.includes_operator, disabled: !editable });
    const fuel = h('input', { type: 'checkbox', checked: !!r?.includes_fuel, disabled: !editable });
    const defRev = r?.revenue_account_id || revOpts.find((a) => /تأجير|إيجار/.test(a.name))?.id || null;
    const rev = combo({ options: revOpts, listKey: 'rent-rev-' + co, value: defRev, placeholder: 'حساب الإيراد', disabled: !editable });
    const notes = h('input', { class: 'input', value: r?.notes || '', disabled: !editable });
    const err = h('div', { class: 'notice bad', style: { display: 'none' } });
    const F = (label, ctl, help) => h('label', { class: 'field' }, h('span', {}, label), ctl, help ? h('small', { class: 'help' }, help) : null);
    m.body.append(h('div', { class: 'form-grid' },
      F('رقم العقد', no), F('العميل', party.el), F('المعدة', eq.el, 'مملوكة، أو مستأجرة من مورد (إعادة تأجير) — معدات هذه الشركة فقط'),
      F('من', start), F('إلى', end, 'فارغ = عقد مفتوح'), F('وحدة السعر', unit), F('السعر للعميل (قبل الضريبة)', rate),
      h('label', { class: 'check' }, op, ' يشمل السائق'), h('label', { class: 'check' }, fuel, ' يشمل الوقود'),
      F('حساب الإيراد', rev.el, 'حساب إيراد يقبل المعدة ولا يطلب مشروعًا'), F('ملاحظات', notes)), err);
    const save = async () => {
      err.style.display = 'none';
      try {
        await rpc('save_equipment_rental', { p: { id: r?.id || null, company_id: co, contract_no: no.value, party_id: party.id, equipment_id: eq.id,
          start_date: start.value || null, end_date: end.value || null, unit: unit.value, rate: rate.value === '' ? null : num(rate.value),
          includes_operator: op.checked, includes_fuel: fuel.checked, revenue_account_id: rev.id, notes: notes.value || null } });
        m.close(); toast('حُفظ عقد التأجير', 'ok'); load();
      } catch (e) { err.textContent = e.message; err.style.display = ''; }
    };
    if (editable) m.foot.append(h('button', { class: 'btn primary', onclick: save }, 'حفظ'));
    if (r && state.can('equipment', 3)) m.foot.append(h('button', { class: 'btn danger', onclick: async () => {
      const reason = await askReason('سبب حذف عقد التأجير', { ok: 'حذف العقد' }); if (reason === null) return;
      try { await rpc('cancel_equipment_rental', { p_id: r.id, p_reason: reason }); m.close(); toast('حُذف عقد التأجير', 'ok'); load(); } catch (e) { err.textContent = e.message; err.style.display = ''; }
    } }, 'حذف العقد'));
    m.foot.append(h('button', { class: 'btn', onclick: () => m.close() }, 'إغلاق'));
  }

  load();
}

// =====================================================================
// لوحة الأسطول: مكان كل معدة في الشهر وتشغيلها
// =====================================================================
function renderFleet(el) {
  const monthIn = h('input', { class: 'input', type: 'month', value: ym(today()), style: { width: 'auto' } });
  const go = frame(el, [h('span', { class: 'help' }, 'الشركات حسب اختيارك أعلى الشاشة'), h('span', {}, 'الشهر'), monthIn], async (out) => {
    const m = monthIn.value || ym(today());
    const sel = new Set(state.selectedCompanies);
    const rows = (await rpc('equipment_fleet', { p_month: monthStart(m) })).filter((r) => sel.has(r.company_id));
    const where = (r) => (r.rental_party ? `عند العميل: ${r.rental_party} (${r.rental_contract})` : r.projects ? `على المشروع: ${r.projects}` : r.lifecycle !== 'active' ? (r.lifecycle === 'sold' ? 'مباعة' : 'مرتجعة') : 'بلا تشغيل مسجّل');
    const owned = rows.filter((r) => r.ownership === 'owned' && r.lifecycle === 'active');
    const cnt = (f) => rows.filter(f).length;
    const avg = owned.length ? owned.reduce((s, r) => s + Number(r.utilization || 0), 0) / owned.length : 0;
    out.append(
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi main' }, h('small', {}, 'متوسط تشغيل المملوكة'), h('b', {}, pct(avg)), h('span', {}, `${owned.length} معدة مملوكة — ${m}`)),
        h('div', { class: 'kpi' }, h('small', {}, 'عند العملاء'), h('b', {}, String(cnt((r) => r.rental_party)))),
        h('div', { class: 'kpi' }, h('small', {}, 'على المشاريع'), h('b', {}, String(cnt((r) => !r.rental_party && r.projects)))),
        h('div', { class: 'kpi' }, h('small', {}, 'بلا تشغيل مسجّل'), h('b', { class: cnt((r) => !r.rental_party && !r.projects && r.lifecycle === 'active') ? 'bad' : '' },
          String(cnt((r) => !r.rental_party && !r.projects && r.lifecycle === 'active'))))),
      h('div', { class: 'card', style: { overflowX: 'auto' } },
        h('p', { class: 'help', style: { margin: '0', padding: '10px 14px' } }, 'التشغيل = (أيام الموقع − العطل + أيام التأجير − العطل) ÷ أيام الشهر. المكان من عقود التأجير والتايم شيت للشهر نفسه.'),
        h('table', { class: 'grid report' },
          h('thead', {}, h('tr', {}, ['الكود', 'المعدة', 'الملكية', 'الشركة', 'المكان', 'أيام الموقع', 'عطل الموقع', 'أيام التأجير', 'عطل التأجير', 'التشغيل', 'صافي القيمة'].map((t) => h('th', {}, t)))),
          h('tbody', {}, rows.length ? rows.map((r) => h('tr', { onclick: () => openFile(r.equipment_id), title: 'فتح ملف المعدة' },
            h('td', { class: 'ltr' }, r.code), h('td', {}, r.name, r.kind === 'vehicle' ? h('small', { class: 'muted' }, ' (سيارة)') : ''),
            h('td', {}, r.ownership === 'rented' ? h('span', { class: 'badge warn' }, `مستأجرة${r.supplier_name ? ' من ' + r.supplier_name : ''}`) : 'مملوكة'),
            h('td', {}, state.companyName(r.company_id)), h('td', { style: { whiteSpace: 'normal', minWidth: '200px' } }, where(r)),
            h('td', { class: 'num' }, ZERO(r.ts_days)), h('td', { class: 'num' }, ZERO(r.ts_breakdown)), h('td', { class: 'num' }, ZERO(r.ru_days)),
            h('td', { class: 'num' }, ZERO(r.ru_breakdown)), h('td', { class: 'num' }, r.ownership === 'owned' ? pct(r.utilization) : ''), h('td', { class: 'num' }, r.nbv !== null ? N(r.nbv) : '')))
            : h('tr', {}, h('td', { colspan: 11, class: 'empty' }, 'لا توجد معدات في الشركات المختارة'))))));
    return { name: `لوحة الأسطول ${m}`, aoa: [['الكود', 'المعدة', 'الملكية', 'الشركة', 'المكان', 'أيام الموقع', 'عطل الموقع', 'أيام التأجير', 'عطل التأجير', 'التشغيل', 'صافي القيمة'],
      ...rows.map((r) => [r.code, r.name, r.ownership === 'rented' ? 'مستأجرة' : 'مملوكة', state.companyName(r.company_id), where(r), Number(r.ts_days), Number(r.ts_breakdown),
        Number(r.ru_days), Number(r.ru_breakdown), r.ownership === 'owned' ? Number(r.utilization) : null, r.nbv !== null ? Number(r.nbv) : null])] };
  });
  const off = state.onCompaniesChange(() => { if (document.body.contains(el)) go(); else off(); });
  go();
}

// =====================================================================
// قائمة دخل قسم المعدات (إدارية — بلا قيود)
// =====================================================================
const DIV_KEYS = ['days_on', 'breakdown', 'hours', 'ext_revenue', 'int_revenue', 'subhire_cost', 'op_costs', 'driver_cost', 'depreciation', 'overhead', 'profit', 'project_info'];

function renderDivision(el) {
  const d0 = today();
  const from = h('input', { class: 'input', type: 'date', value: d0.slice(0, 8) + '01', style: { width: 'auto' } });
  const to = h('input', { class: 'input', type: 'date', value: d0, style: { width: 'auto' } });
  const go = frame(el, [h('span', { class: 'help' }, 'الشركات المالكة حسب اختيارك أعلى الشاشة'), h('span', {}, 'من'), from, h('span', {}, 'إلى'), to], async (out) => {
    const [rows, ohCfg] = await Promise.all([
      rpc('equipment_division', { p_companies: companiesArg(), p_from: from.value || null, p_to: to.value || null }, 'accounting'),
      core.from('settings').select('company_id, value').eq('key', 'equipment.overhead_cost_centers').eq('status', 'active')]);
    const t = rows.reduce((s, r) => { DIV_KEYS.forEach((k) => { s[k] = (s[k] || 0) + Number(r[k] || 0); }); return s; }, {});
    const eqRows = rows.filter((r) => r.equipment_id);
    const extra = rows.filter((r) => !r.equipment_id);
    const subhire = eqRows.filter((r) => r.ownership === 'rented');
    const missing = eqRows.filter((r) => r.ownership === 'owned' && !r.has_asset_data).length;
    const work = (r) => Math.max(Number(r.days_on) - Number(r.breakdown), 0);
    const anyOh = (ohCfg.data || []).some((x) => Array.isArray(x.value) && x.value.length);
    const line = (label, v0, opts = {}, v = Number(v0) || 0) => h('tr', { style: { cursor: 'default' }, class: opts.cls || '' }, h('td', { style: { paddingInlineStart: opts.indent ? '24px' : '' } }, label),
      h('td', { class: neg(v) }, N(v)), h('td', { class: 'help', style: { whiteSpace: 'normal' } }, opts.help || ''));
    const revenue = (t.ext_revenue || 0) + (t.int_revenue || 0);
    const costs = (t.subhire_cost || 0) + (t.op_costs || 0) + (t.driver_cost || 0) + (t.depreciation || 0) + (t.overhead || 0);
    out.append(
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi main' }, h('small', {}, 'ربح القسم'), h('b', { class: Number(t.profit) < 0 ? 'bad' : '' }, N(t.profit || 0)),
          h('span', {}, `${eqRows.filter((r) => r.ownership === 'owned').length} مملوكة، ${subhire.length} معاد تأجيرها`)),
        h('div', { class: 'kpi' }, h('small', {}, 'الإيراد'), h('b', {}, N(revenue)), h('span', {}, `خارجي ${N(t.ext_revenue || 0)} — داخلي ${N(t.int_revenue || 0)}`)),
        h('div', { class: 'kpi' }, h('small', {}, 'هامش إعادة التأجير'), h('b', {}, N(subhire.reduce((s, r) => s + Number(r.ext_revenue) - Number(r.subhire_cost), 0)))),
        h('div', { class: 'kpi' }, h('small', {}, 'المصاريف العامة للقسم'), h('b', {}, N(t.overhead || 0)), h('span', {}, anyOh ? 'موزعة بأيام التشغيل' : 'لم تُحدَّد مراكز التكلفة'))),
      !anyOh ? h('p', { class: 'notice warn' }, 'لم تُحدَّد مراكز تكلفة المصاريف العامة للقسم — حددها من «الإهلاك وبيانات الأصول ← إعدادات القسم» ليدخل فيها راتب مدير المعدات والورشة والحوش وغيرها.') : '',
      missing ? h('p', { class: 'notice warn' }, `${missing} معدة مملوكة بياناتها ناقصة (تاريخ الشراء أو السعر أو العمر) فلا يُحسب إهلاكها — أكملها من «الإهلاك وبيانات الأصول».`) : '',
      h('div', { class: 'card', style: { marginBottom: '12px' } },
        h('div', { class: 'toolbar' }, h('strong', {}, 'قائمة دخل القسم')),
        h('div', { class: 'table-wrap' }, h('table', { class: 'grid report' }, h('tbody', {},
          line('إيراد التأجير للعملاء', t.ext_revenue || 0, { help: 'أسطر الإيراد التي عليها المعدة (مملوكة أو معاد تأجيرها)' }),
          line('الإيراد الداخلي من المشاريع', t.int_revenue || 0, { help: 'التايم شيت بالسعر الداخلي — يقابله المبلغ نفسه تكلفةً في ربحية المشاريع، فلا أثر له على ربح الشركة' }),
          line('إجمالي الإيراد', revenue, { cls: 'sub' }),
          line('إيجار المعدات المعاد تأجيرها', -(t.subhire_cost || 0), { indent: true, help: 'إيجار المورد على المعدة المستأجرة بلا مشروع' }),
          line('مصاريف التشغيل والصيانة', -(t.op_costs || 0), { indent: true, help: 'أسطر المصروف على المعدة المملوكة بلا مشروع' }),
          line('السائق المحمّل على المعدات', -(t.driver_cost || 0), { indent: true }),
          line('الإهلاك', -(t.depreciation || 0), { indent: true, help: 'المقيد بالمعدة، ومحسوب من الكارت لما قبل بداية القيود المقترحة' }),
          line('المصاريف العامة للقسم', -(t.overhead || 0), { indent: true }),
          line('إجمالي التكاليف', -costs, { cls: 'sub' }),
          line('ربح القسم', t.profit || 0, { cls: 'group' }),
          line('أثر القسم في ربح الشركة', (t.profit || 0) - (t.int_revenue || 0), { help: 'ربح القسم بعد استبعاد الإيراد الداخلي — هذا الجزء الظاهر من القسم في القوائم المالية' }))))),
      eqRows.filter((r) => r.ownership === 'owned' && Number(r.profit)).length > 1 ? h('div', { class: 'card an-rank' }, h('div', { class: 'toolbar' }, h('strong', {}, 'ربح كل معدة'), h('span', { class: 'help' }, 'اضغط على المعدة في الجدول للتفاصيل')),
        hbars([...eqRows].sort((a, b) => Number(b.profit) - Number(a.profit)).map((r) => ({ label: `${r.code} — ${r.name}`, value: Number(r.profit),
          sub: `إيراد ${N(Number(r.ext_revenue) + Number(r.int_revenue))} — تكلفة ${N(Number(r.ext_revenue) + Number(r.int_revenue) - Number(r.profit))}` })), { max: 15 })) : '',
      h('div', { class: 'card' }, h('div', { class: 'toolbar' }, h('strong', {}, 'كل معدة'),
        h('span', { class: 'help' }, 'أيام التشغيل = أيام الموقع والتأجير ناقص العطل. «للعلم: على المشاريع» لا يدخل في الربح؛ للمعدة المستأجرة هو إيجارها المحمّل على مشاريعنا.')),
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid report' },
        h('thead', {}, h('tr', {}, ['الكود', 'المعدة', 'الشركة', 'أيام التشغيل', 'العطل', 'الساعات', 'إيراد خارجي', 'إيراد داخلي', 'إيجار المورد', 'التشغيل والصيانة', 'السائق', 'الإهلاك', 'مصاريف عامة', 'الربح', 'للعلم: على المشاريع'].map((x) => h('th', {}, x)))),
        h('tbody', {}, rows.length ? [...eqRows.map((r) => h('tr', { onclick: () => detail(r, from.value, to.value) },
          h('td', { class: 'ltr' }, r.code), h('td', {}, r.name, r.kind === 'vehicle' ? h('small', { class: 'muted' }, ' (سيارة)') : '',
            r.ownership === 'rented' ? h('span', { class: 'badge warn', style: { marginInlineStart: '6px' } }, 'مستأجرة') : '',
            r.ownership === 'owned' && !r.has_asset_data ? h('span', { class: 'badge warn', style: { marginInlineStart: '6px' }, title: 'تاريخ الشراء أو السعر أو العمر ناقص — من «الإهلاك وبيانات الأصول»' }, 'بيانات ناقصة') : ''),
          h('td', {}, state.companyName(r.company_id)), h('td', { class: 'num' }, ZERO(work(r))), h('td', { class: 'num' }, ZERO(r.breakdown)), h('td', { class: 'num' }, ZERO(r.hours)),
          h('td', { class: 'num' }, ZERO(r.ext_revenue)), h('td', { class: 'num' }, ZERO(r.int_revenue)), h('td', { class: 'num' }, ZERO(r.subhire_cost)), h('td', { class: 'num' }, ZERO(r.op_costs)),
          h('td', { class: 'num' }, ZERO(r.driver_cost)), h('td', { class: 'num' }, ZERO(r.depreciation)), h('td', { class: 'num' }, ZERO(r.overhead)), h('td', { class: neg(r.profit) }, N(r.profit)),
          h('td', { class: 'num muted' }, ZERO(r.project_info)))),
          ...extra.map((r) => h('tr', { style: { cursor: 'default' } }, h('td', {}), h('td', { colspan: 11 }, r.name, h('span', { class: 'help' }, ' — لا أيام تشغيل في الفترة')),
            h('td', { class: 'num' }, N(r.overhead)), h('td', { class: neg(r.profit) }, N(r.profit)), h('td', {})))]
          : h('tr', {}, h('td', { colspan: 15, class: 'empty' }, 'لا توجد معدات في الشركات المختارة'))),
        h('tfoot', {}, h('tr', {}, h('td', { colspan: 3 }, 'الإجمالي'), h('td', { class: 'num' }, N(eqRows.reduce((s, r) => s + work(r), 0))),
          ...['breakdown', 'hours', 'ext_revenue', 'int_revenue', 'subhire_cost', 'op_costs', 'driver_cost', 'depreciation', 'overhead'].map((k) => h('td', { class: 'num' }, N(t[k] || 0))),
          h('td', { class: neg(t.profit) }, N(t.profit || 0)), h('td', { class: 'num' }, N(t.project_info || 0))))))));
    const head = ['الكود', 'المعدة', 'الملكية', 'الشركة', 'أيام التشغيل', 'العطل', 'الساعات', 'إيراد خارجي', 'إيراد داخلي', 'إيجار المورد', 'التشغيل والصيانة', 'السائق', 'الإهلاك', 'مصاريف عامة', 'الربح', 'للعلم: على المشاريع'];
    return { name: `قائمة دخل قسم المعدات ${from.value} — ${to.value}`, aoa: [head, ...rows.map((r) => [r.code || '', r.name, r.ownership === 'rented' ? 'مستأجرة' : r.ownership ? 'مملوكة' : '',
      state.companyName(r.company_id), work(r), Number(r.breakdown), Number(r.hours), Number(r.ext_revenue), Number(r.int_revenue), Number(r.subhire_cost), Number(r.op_costs),
      Number(r.driver_cost), Number(r.depreciation), Number(r.overhead), Number(r.profit), Number(r.project_info)])] };
  });
  const off = state.onCompaniesChange(() => { if (document.body.contains(el)) go(); else off(); });
  go();
}

// تفاصيل معدة: التايم شيت + الإيرادات + المصاريف على المعدة + مصاريف على المشاريع للعلم
async function detail(r, from, to) {
  const m = modal({ title: `${r.code} — ${r.name}`, size: 'wide' });
  m.foot.append(h('button', { class: 'btn', onclick: () => { m.close(); openFile(r.equipment_id); } }, 'ملف المعدة كاملًا'), h('button', { class: 'btn', onclick: () => m.close() }, 'إغلاق'));
  m.body.append(h('div', { class: 'empty' }, 'جارٍ التحميل…'));
  try {
    const [ch, lines] = await Promise.all([
      rpc('equipment_charges', { p_companies: null, p_from: from || null, p_to: to || null, p_side: 'equipment' }, 'accounting'),
      rpc('analysis_lines_party', { p_kind: 'equipment', p_id: r.equipment_id, p_companies: null, p_from: from || null, p_to: to || null }, 'accounting')
        .catch(() => rpc('analysis_lines', { p_kind: 'equipment', p_id: r.equipment_id, p_companies: null, p_from: from || null, p_to: to || null }, 'accounting'))]);
    const mine = ch.filter((x) => x.equipment_id === r.equipment_id);
    const rev = lines.filter((x) => x.account_type === 'revenue');
    const ex = lines.filter((x) => x.account_type === 'expense' && !x.project_name);
    const pex = lines.filter((x) => x.account_type === 'expense' && x.project_name);
    const tbl = (head, list, cells) => h('table', { class: 'grid report' }, h('thead', {}, h('tr', {}, head.map((x) => h('th', {}, x)))),
      h('tbody', {}, list.length ? list.map((x) => h('tr', { style: { cursor: 'default' } }, cells(x).map((c, i) => h('td', i === cells(x).length - 1 ? { class: 'num' } : {}, c))))
        : h('tr', {}, h('td', { colspan: head.length, class: 'empty' }, 'لا يوجد'))));
    const lineCells = (x) => [fmt.date(x.entry_date), x.entry_ref, `${x.account_code} — ${x.account_name}`, x.party_name || '', x.description || '', x.project_name || '', N(x.amount)];
    m.body.replaceChildren(
      r.ownership === 'owned' ? h('div', { class: 'section-title' }, 'التايم شيت (إيراد داخلي)') : '',
      r.ownership === 'owned' ? tbl(['الشهر', 'المشروع', 'الشركة المتحمّلة', 'أيام', 'ساعات', 'السعر', 'السائق على المعدة', 'التحميل'], mine,
        (x) => [x.month.slice(0, 7), `${x.project_code} — ${x.project_name}`, state.companyName(x.company_id), ZERO(x.days), ZERO(x.hours), `${N(x.rate)} / ${unitName(x.unit)}`,
          ZERO(x.driver_cost), x.billed ? 'بفاتورة' : N(x.amount)]) : '',
      h('div', { class: 'section-title' }, 'إيراد الفواتير'),
      tbl(['التاريخ', 'القيد', 'الحساب', 'الطرف', 'البيان', 'المشروع', 'المبلغ'], rev, lineCells),
      h('div', { class: 'section-title' }, r.ownership === 'rented' ? 'إيجار المورد وغيره على المعدة (بلا مشروع)' : 'المصاريف المحسوبة على المعدة (بلا مشروع)'),
      tbl(['التاريخ', 'القيد', 'الحساب', 'الطرف', 'البيان', 'المشروع', 'المبلغ'], ex, lineCells),
      h('div', { class: 'section-title' }, 'للعلم: مصاريف عليها المعدة والمشروع (محسوبة على المشروع)'),
      tbl(['التاريخ', 'القيد', 'الحساب', 'الطرف', 'البيان', 'المشروع', 'المبلغ'], pex, lineCells),
      Number(r.depreciation) ? h('p', { class: 'help' }, `الإهلاك في الفترة: ${N(r.depreciation)} (المقيد بالمعدة بعد بداية القيود المقترحة، ومحسوب من بطاقة الأصل لما قبلها)`) : '',
      Number(r.overhead) ? h('p', { class: 'help' }, `نصيبها من المصاريف العامة للقسم: ${N(r.overhead)} (بأيام التشغيل)`) : '');
  } catch (e) { m.body.replaceChildren(h('div', { class: 'notice bad' }, e.message)); }
}

// =====================================================================
// الإهلاك وبيانات الأصول (+ إعدادات القسم)
// =====================================================================
function renderDepreciation(el) {
  let co = singleCompany();
  const coSel = companySelect((v) => { co = v; load(); });
  const monthIn = h('input', { class: 'input', type: 'month', value: ym(today()), style: { width: 'auto' } });
  monthIn.addEventListener('change', () => load());
  const canEdit = state.can('equipment', 3);
  const admin = !!state.profile?.is_admin;
  const settingsBox = h('div', { class: 'card', style: { marginBottom: '12px' } });
  const checkBox = h('div');
  const out = h('div');
  const saveBtn = h('button', { class: 'btn primary', disabled: !canEdit, onclick: () => saveAssets() }, 'حفظ بيانات الأصول');
  const propBtn = h('button', { class: 'btn', disabled: !state.can('accounting', 2), onclick: () => propose() }, 'إنشاء قيد الإهلاك المقترح للشهر');
  el.replaceChildren(
    h('div', { class: 'card', style: { marginBottom: '12px' } },
      h('div', { class: 'toolbar' }, h('label', {}, 'الشركة '), coSel, h('label', {}, 'الشهر '), monthIn, h('div', { class: 'grow' }), saveBtn, propBtn),
      h('p', { class: 'help', style: { margin: '8px 0 0' } },
        'قسط ثابت شهري = (السعر − الخردة) ÷ شهور العمر، وأول شهر بنسبة أيامه من يوم الشراء (اكتب أول الشهر ليُحسب الشهر كاملًا). ',
        'مجمع الإهلاك الافتتاحي: إذا تُرك فارغًا يُحسب من البيانات، وإذا كُتب رقم المراجع يُستخدم ويتوزع الباقي على باقي العمر. ',
        'القيد المقترح يذهب إلى «المحاسبة ← القيود المقترحة» ولا يُرحَّل إلا بعد اعتماده.')),
    settingsBox, checkBox, out);

  let rows = []; let accounts = []; let ccs = [];

  async function load() {
    out.replaceChildren(h('div', { class: 'empty' }, 'جارٍ التحميل…'));
    try {
      const m = monthIn.value || ym(today());
      const [sch, chk, accs, st, cc] = await Promise.all([
        rpc('depreciation_schedule', { p_company: co, p_month: monthStart(m) }, 'accounting'),
        rpc('depreciation_check', { p_company: co }, 'accounting'),
        acc.from('accounts').select('id, code, name, account_type, is_postable').eq('company_id', co).eq('status', 'active').eq('is_postable', true).in('account_type', ['asset', 'expense']).order('code'),
        core.from('settings').select('id, key, company_id, value').in('key', ['equipment.depr_accounts', 'equipment.depr_start', 'equipment.overhead_cost_centers']).eq('status', 'active'),
        core.from('cost_centers').select('id, code, name, company_id').eq('status', 'active').order('code')]);
      if (accs.error) throw new Error(accs.error.message);
      accounts = accs.data || [];
      ccs = (cc.data || []).filter((c) => !c.company_id || c.company_id === co);
      rows = sch.map((r) => ({ ...r, _v: { purchase_date: r.purchase_date || '', purchase_cost: r.purchase_cost ?? '', salvage_value: r.salvage_value ?? '', life_years: r.life_years ?? '', depr_opening: r.depr_opening ?? '' }, _dirty: false }));
      const sd = st.data || [];
      drawSettings(sd.find((x) => x.key === 'equipment.depr_accounts' && x.company_id === co), sd.find((x) => x.key === 'equipment.depr_start' && !x.company_id),
        sd.find((x) => x.key === 'equipment.overhead_cost_centers' && x.company_id === co), chk);
      drawCheck(chk);
      draw(m);
    } catch (e) { out.replaceChildren(h('div', { class: 'notice bad' }, e.message)); }
  }

  function drawSettings(cfgRow, startRow, ohRow, chk) {
    const cfg = cfgRow?.value || {};
    const sel = (type, v) => h('select', { class: 'input', disabled: !admin, style: { width: '100%', maxWidth: '100%' } }, h('option', { value: '' }, '—'),
      accounts.filter((a) => a.account_type === type).map((a) => h('option', { value: a.id, selected: a.id === v }, `${a.code} — ${a.name}`)));
    const f = { equipment: { expense: sel('expense', cfg.equipment?.expense), accum: sel('asset', cfg.equipment?.accum) },
      vehicle: { expense: sel('expense', cfg.vehicle?.expense), accum: sel('asset', cfg.vehicle?.accum) } };
    const start = h('input', { class: 'input', type: 'date', value: chk.start, disabled: !admin, style: { width: 'auto' } });
    const ohSel = new Set(Array.isArray(ohRow?.value) ? ohRow.value : []);
    const ohBoxes = ccs.map((c) => { const b = h('input', { type: 'checkbox', value: c.id, checked: ohSel.has(c.id), disabled: !admin }); return { c, b }; });
    const save = async () => {
      const value = { equipment: { expense: f.equipment.expense.value || null, accum: f.equipment.accum.value || null }, vehicle: { expense: f.vehicle.expense.value || null, accum: f.vehicle.accum.value || null } };
      const r1 = cfgRow ? await core.from('settings').update({ value }).eq('id', cfgRow.id)
        : await core.from('settings').insert({ key: 'equipment.depr_accounts', company_id: co, value, description: 'حسابات الإهلاك (المصروف والمجمع) للمعدات والسيارات' });
      if (r1.error) { toast(r1.error.message, 'bad'); return; }
      const oh = ohBoxes.filter((x) => x.b.checked).map((x) => x.c.id);
      const r3 = ohRow ? await core.from('settings').update({ value: oh }).eq('id', ohRow.id)
        : oh.length ? await core.from('settings').insert({ key: 'equipment.overhead_cost_centers', company_id: co, value: oh, description: 'مراكز تكلفة المصاريف العامة لقسم المعدات' }) : { error: null };
      if (r3.error) { toast(r3.error.message, 'bad'); return; }
      if (start.value && start.value !== chk.start) {
        const v = start.value.slice(0, 8) + '01';
        const r2_ = startRow ? await core.from('settings').update({ value: v }).eq('id', startRow.id)
          : await core.from('settings').insert({ key: 'equipment.depr_start', value: v, description: 'أول شهر لقيود الإهلاك المقترحة بالمعدة (ما قبله مقيد إجماليًا)' });
        if (r2_.error) { toast(r2_.error.message, 'bad'); return; }
      }
      toast('حُفظت الإعدادات', 'ok'); load();
    };
    settingsBox.replaceChildren(
      h('div', { class: 'section-title', style: { marginTop: 0 } }, `إعدادات القسم — ${state.companyName(co)}`),
      h('div', { class: 'grid2', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 20em), 1fr))', gap: '8px 16px' } },
        h('label', {}, 'المعدات — مصروف الإهلاك ', f.equipment.expense), h('label', {}, 'المعدات — مجمع الإهلاك ', f.equipment.accum),
        h('label', {}, 'السيارات — مصروف الإهلاك ', f.vehicle.expense), h('label', {}, 'السيارات — مجمع الإهلاك ', f.vehicle.accum),
        h('label', {}, 'أول شهر للقيود المقترحة ', start, h('span', { class: 'help' }, ' (كل الشركات — ما قبله مقيد إجماليًا)'))),
      h('div', { style: { marginTop: '10px' } }, h('b', {}, 'مراكز تكلفة المصاريف العامة للقسم '),
        h('span', { class: 'help' }, '(راتب مدير المعدات، الورشة، الحوش، اشتراكات GPS… — المصروف على هذه المراكز بلا معدة ولا مشروع يدخل في قائمة دخل القسم ويتوزع على المعدات بأيام التشغيل)'),
        h('div', { class: 'eq-oh', style: { display: 'flex', flexWrap: 'wrap', gap: '6px 16px', marginTop: '6px' } },
          ohBoxes.length ? ohBoxes.map((x) => h('label', { class: 'check' }, x.b, ` ${x.c.code} — ${x.c.name}`)) : h('span', { class: 'help' }, 'لا توجد مراكز تكلفة لهذه الشركة — أضف مركزًا من «البيانات الأساسية ← مراكز التكلفة»'))),
      admin ? h('div', { class: 'toolbar', style: { marginTop: '8px' } }, h('button', { class: 'btn', onclick: save }, 'حفظ الإعدادات')) : h('p', { class: 'help' }, 'تعديل الإعدادات للمدير فقط'));
  }

  // ملاحظة 32: لا «متطابق» قبل تحديد الحسابات وإدخال الكروت
  function drawCheck(c) {
    const ready = c.configured && rows.some((r) => r.complete);
    const diff = (a, b) => r2(Number(a) - Number(b));
    const badge = (d) => (!ready ? h('span', { class: 'badge' }, 'غير محدد')
      : h('span', { class: 'badge ' + (Math.abs(d) < 1 ? 'ok' : 'warn') }, Math.abs(d) < 1 ? 'متطابق' : 'فرق ' + N(d)));
    checkBox.replaceChildren(h('div', { class: 'card', style: { marginBottom: '12px' } },
      h('div', { class: 'section-title', style: { marginTop: 0 } }, 'مطابقة جدول الأصول مع الدفاتر'),
      !c.configured ? h('p', { class: 'notice warn' }, 'حدد حسابات الإهلاك أعلاه لتعمل المطابقة.')
        : !ready ? h('p', { class: 'notice warn' }, 'أدخل بيانات الأصول (تاريخ الشراء والسعر والعمر) لتعمل المطابقة.') : '',
      h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'grid report' }, h('tbody', {},
        h('tr', { style: { cursor: 'default' } }, h('td', { style: { whiteSpace: 'normal' } }, `مجمع الإهلاك في ${c.opening_date}: الكروت`), h('td', { class: 'num' }, N(c.register_opening)),
          h('td', {}, 'الدفاتر'), h('td', { class: 'num' }, N(c.book_accum)), h('td', {}, badge(diff(c.register_opening, c.book_accum)))),
        h('tr', { style: { cursor: 'default' } }, h('td', { style: { whiteSpace: 'normal' } }, `إهلاك ${c.year_from.slice(0, 4)} حتى ${c.opening_date}: محسوب من الكروت`), h('td', { class: 'num' }, N(c.register_year)),
          h('td', {}, 'المقيد'), h('td', { class: 'num' }, N(c.book_year)), h('td', {}, badge(diff(c.register_year, c.book_year))))))),
      c.missing ? h('p', { class: 'help' }, `${c.missing} معدة بياناتها ناقصة (تاريخ الشراء أو السعر أو العمر) — لا تدخل في المطابقة ولا في القيد.`) : ''));
  }

  function draw(m) {
    const inp = (r, k, type = 'num') => {
      const x = h('input', { class: 'input cell-input' + (type === 'num' ? ' num' : ''), type: type === 'date' ? 'date' : 'text', inputmode: type === 'num' ? 'decimal' : undefined,
        value: r._v[k] ?? '', disabled: !canEdit, placeholder: k === 'depr_opening' && r.opening_calc !== null ? N(r.opening_calc) : '' });
      x.addEventListener('input', () => { r._v[k] = x.value; r._dirty = true; tr(r).classList.add('dirty'); });
      return x;
    };
    const trMap = new Map();
    const tr = (r) => trMap.get(r);
    const t = rows.reduce((s, r) => { s.c += Number(r.purchase_cost || 0); s.m += Number(r.month_amount || 0); s.a += Number(r.accum_month_end || 0); s.n += Number(r.nbv || 0); return s; }, { c: 0, m: 0, a: 0, n: 0 });
    const body = rows.map((r) => {
      const row = h('tr', { style: { cursor: 'default' } },
        h('td', { class: 'ltr' }, r.code), h('td', {}, r.name, r.kind === 'vehicle' ? h('small', { class: 'muted' }, ' (سيارة)') : '',
          r.lifecycle !== 'active' ? h('span', { class: 'badge', style: { marginInlineStart: '6px' } }, r.lifecycle === 'sold' ? 'مباعة' : 'مرتجعة') : ''),
        h('td', { style: { width: '140px' } }, inp(r, 'purchase_date', 'date')), h('td', { style: { width: '120px' } }, inp(r, 'purchase_cost')),
        h('td', { style: { width: '100px' } }, inp(r, 'salvage_value')), h('td', { style: { width: '70px' } }, inp(r, 'life_years')),
        h('td', { style: { width: '120px' } }, inp(r, 'depr_opening')),
        h('td', { class: 'num' }, r.end_of_life ? fmt.date(r.end_of_life) : ''),
        h('td', { class: 'num' }, ZERO(r.month_amount)), h('td', { class: 'num' }, ZERO(r.accum_month_end)), h('td', { class: 'num' }, r.complete ? N(r.nbv) : ''),
        h('td', { class: 'num muted', title: 'السعر الداخلي من بطاقة المعدة ← الأسعار' }, r.internal_rate !== null ? `${N(r.internal_rate)} / ${unitName(r.internal_unit)}` : '—'));
      trMap.set(r, row); return row;
    });
    out.replaceChildren(h('div', { class: 'card', style: { overflowX: 'auto' } },
      h('div', { class: 'toolbar' }, h('strong', {}, `المعدات والسيارات المملوكة — ${state.companyName(co)}`), h('span', { class: 'help' }, `أرقام الإهلاك لشهر ${m}`)),
      h('table', { class: 'grid je-grid' },
        h('thead', {}, h('tr', {}, ['الكود', 'المعدة', 'تاريخ الشراء', 'السعر', 'الخردة', 'العمر (سنوات)', 'مجمع افتتاحي', 'نهاية العمر', 'إهلاك الشهر', 'المجمع آخر الشهر', 'صافي القيمة', 'السعر الداخلي'].map((x) => h('th', {}, x)))),
        h('tbody', {}, body.length ? body : h('tr', {}, h('td', { colspan: 12, class: 'empty' }, 'لا توجد معدات مملوكة لهذه الشركة — أضفها من «البيانات الأساسية ← المعدات والسيارات»'))),
        h('tfoot', {}, h('tr', {}, h('td', { colspan: 3 }, `${rows.length} معدة`), h('td', { class: 'num' }, N(t.c)), h('td', { colspan: 4 }),
          h('td', { class: 'num' }, N(t.m)), h('td', { class: 'num' }, N(t.a)), h('td', { class: 'num' }, N(t.n)), h('td', {}))))));
  }

  async function saveAssets() {
    const dirty = rows.filter((r) => r._dirty);
    if (!dirty.length) { toast('لا توجد تعديلات', ''); return; }
    const errs = [];
    for (const r of dirty) {
      const v = r._v; const n = (x) => (String(x ?? '').trim() === '' ? null : num(x));
      try { await rpc('save_equipment_asset', { p_id: r.equipment_id, p: { purchase_date: v.purchase_date || null, purchase_cost: n(v.purchase_cost), salvage_value: n(v.salvage_value), life_years: n(v.life_years), depr_opening: n(v.depr_opening) } }); }
      catch (e) { errs.push(e.message); }
    }
    if (errs.length) toast(errs.slice(0, 3).join(' • '), 'bad'); else toast(`حُفظت بيانات ${dirty.length} معدة`, 'ok');
    load();
  }

  async function propose() {
    const m = monthIn.value || ym(today());
    if (rows.some((r) => r._dirty)) { toast('احفظ بيانات الأصول أولًا', 'warn'); return; }
    if (!await confirmDialog(`إنشاء قيد إهلاك شهر ${m} المقترح لـ${state.companyName(co)}؟ يذهب إلى «القيود المقترحة» ولا يُرحَّل إلا بعد اعتماده.`, { ok: 'إنشاء' })) return;
    try {
      const r = await rpc('propose_depreciation', { p_company: co, p_month: monthStart(m) }, 'accounting');
      toast(`أُنشئ قيد مقترح بـ${N(r.total)} على ${r.count} معدة${r.missing ? ` — ${r.missing} معدة بياناتها ناقصة لم تدخل` : ''} — اعتمده من المحاسبة ← القيود المقترحة`, 'ok');
    } catch (e) { toast(e.message, 'bad'); }
  }

  load();
}

// =====================================================================
// الإهلاك المتوقع (ملاحظة 37): كل معدة سنة بسنة حتى نهاية عمرها، والتحقق أن الإجمالي = السعر − الخردة
// =====================================================================
function renderProjection(el) {
  let co = singleCompany();
  const coSel = companySelect((v) => { co = v; go(); });
  coSel.dataset.co = '1';
  const go = frame(el, [h('label', {}, 'الشركة '), coSel], async (out) => {
    const data = await rpc('depreciation_projection', { p_company: co }, 'accounting');
    const years = [...new Set(data.map((r) => r.yr))].sort((a, b) => a - b);
    const byEq = new Map();
    for (const r of data) {
      if (!byEq.has(r.equipment_id)) byEq.set(r.equipment_id, { ...r, y: new Map(), total: 0 });
      const e = byEq.get(r.equipment_id); e.y.set(r.yr, Number(r.amount)); e.total += Number(r.amount);
    }
    const eqs = [...byEq.values()];
    const base = (e) => Number(e.purchase_cost) - Number(e.salvage_value);
    const tot = { base: eqs.reduce((s, e) => s + base(e), 0), total: eqs.reduce((s, e) => s + e.total, 0) };
    const yTot = (y) => eqs.reduce((s, e) => s + (e.y.get(y) || 0), 0);
    const diffAll = r2(tot.base - tot.total);
    out.append(
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi main' }, h('small', {}, 'إجمالي إهلاك العمر'), h('b', {}, N(tot.total)), h('span', {}, `${eqs.length} معدة بياناتها كاملة`)),
        h('div', { class: 'kpi' }, h('small', {}, 'التكلفة − الخردة'), h('b', {}, N(tot.base))),
        h('div', { class: 'kpi' }, h('small', {}, 'الفرق'), h('b', { class: Math.abs(diffAll) < 0.05 ? '' : 'bad' }, N(diffAll)),
          h('span', {}, Math.abs(diffAll) < 0.05 ? 'متطابق: كل معدة تُهلك بقيمتها بالضبط' : 'راجع المعدات التي فيها فرق'))),
      h('div', { class: 'card', style: { overflowX: 'auto' } },
        h('p', { class: 'help', style: { margin: '0', padding: '10px 14px' } }, 'بالحسبة نفسها التي تُبنى بها قيود الإهلاك المقترحة. المعدات التي بياناتها ناقصة لا تظهر هنا. السعر هنا = سعر الكارت؛ قارن إجماليه برصيد حسابات الأصول في الدفاتر.'),
        h('table', { class: 'grid report' },
          h('thead', {}, h('tr', {}, ['الكود', 'المعدة', 'تاريخ الشراء', 'العمر', 'التكلفة − الخردة', ...years.map(String), 'الإجمالي', 'الفرق'].map((t) => h('th', {}, t)))),
          h('tbody', {}, eqs.length ? eqs.map((e) => { const d = r2(base(e) - e.total); return h('tr', { style: { cursor: 'default' } },
            h('td', { class: 'ltr' }, e.code), h('td', {}, e.name, e.kind === 'vehicle' ? h('small', { class: 'muted' }, ' (سيارة)') : ''),
            h('td', {}, fmt.date(e.purchase_date)), h('td', { class: 'num' }, String(Number(e.life_years))), h('td', { class: 'num' }, N(base(e))),
            ...years.map((y) => h('td', { class: 'num' }, ZERO(e.y.get(y)))), h('td', { class: 'num' }, N(e.total)),
            h('td', { class: Math.abs(d) < 0.05 ? 'num' : 'num neg' }, Math.abs(d) < 0.05 ? '0.00' : N(d))); })
            : h('tr', {}, h('td', { colspan: years.length + 7, class: 'empty' }, 'لا توجد معدات مملوكة بياناتها كاملة لهذه الشركة'))),
          h('tfoot', {}, h('tr', {}, h('td', { colspan: 4 }, 'الإجمالي'), h('td', { class: 'num' }, N(tot.base)), ...years.map((y) => h('td', { class: 'num' }, N(yTot(y)))),
            h('td', { class: 'num' }, N(tot.total)), h('td', { class: 'num' }, N(diffAll)))))));
    return { name: `الإهلاك المتوقع — ${state.companyName(co)}`, aoa: [['الكود', 'المعدة', 'تاريخ الشراء', 'العمر', 'التكلفة − الخردة', ...years.map(String), 'الإجمالي', 'الفرق'],
      ...eqs.map((e) => [e.code, e.name, e.purchase_date, Number(e.life_years), base(e), ...years.map((y) => e.y.get(y) || 0), r2(e.total), r2(base(e) - e.total)]),
      ['الإجمالي', '', '', '', r2(tot.base), ...years.map((y) => r2(yTot(y))), r2(tot.total), diffAll]] };
  });
  go();
}

// =====================================================================
// المطالبة الداخلية للمشاريع (ملاحظة 40): بيان شهري لكل مشروع بإيجار المعدات المملوكة من التايم شيت
//   بالسعر الداخلي — للعرض والطباعة فقط بلا قيود ولا ضريبة. الصافي = الإيجار − السائق المشمول في السعر
//   (نفس الرقم الظاهر على المشروع في «ربحية المشاريع»)
// =====================================================================
const IC_TITLE = 'مطالبة داخلية — إيجار المعدات المملوكة';
const kpiBox = (label, value) => h('div', { class: 'kpi' }, h('small', {}, label), h('b', {}, value));
const q4 = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 4 });

function renderClaims(el) {
  let co = singleCompany();
  const coSel = companySelect((v) => { co = v; go(); });
  const monthIn = h('input', { class: 'input', type: 'month', value: ym(today()), style: { width: 'auto' } });
  monthIn.addEventListener('change', () => go());
  const printBlocks = (list, fs) => printLetterhead(co, list.map((b) => ({ title: IC_TITLE, period: `شهر ${b.m}`, body: b.body })),
    { sign: true, fs, docTitle: list.length === 1 ? `${list[0].ref} ${list[0].g.project_name}` : `المطالبات الداخلية ${state.companyName(co)} ${list[0].m}` });

  const block = (g, m) => {
    const rows = g.rows;
    const total = r2(rows.reduce((s, r) => s + Number(r.amount), 0));
    const drv = r2(rows.reduce((s, r) => s + Number(r.driver_cost), 0));
    const net = r2(total - drv);
    const ref = `IC-${m.replace('-', '')}-${g.project_code}`;
    const body = h('div', {},
      h('div', { class: 'ic-meta' },
        h('div', {}, h('b', {}, 'المشروع:'), h('span', {}, `${g.project_code} — ${g.project_name}`)),
        h('div', {}, h('b', {}, 'الشركة:'), h('span', {}, state.companyName(co))),
        h('div', {}, h('b', {}, 'الشهر:'), h('span', { class: 'ltr' }, m)),
        h('div', {}, h('b', {}, 'المرجع:'), h('span', { class: 'ltr' }, ref))),
      h('div', { class: 'ic-note' }, 'بيان داخلي بتكلفة المعدات المملوكة على المشروع حسب التايم شيت بالسعر الداخلي. لا يترتب عليه قيد ولا ضريبة، وليس فاتورة.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid report' },
        h('thead', {}, h('tr', {}, ['م', 'المعدة', 'أيام الموقع', 'العطل', 'الساعات', 'الكمية', 'السعر الداخلي', 'المبلغ'].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows.map((r, i) => h('tr', { style: { cursor: 'default' } },
          h('td', {}, String(i + 1)),
          h('td', {}, `${r.equipment_code} — ${r.equipment_name}`, r.eq_company_id !== co ? h('small', { class: 'muted' }, ` (معدة ${state.companyName(r.eq_company_id)})`) : ''),
          h('td', { class: 'num' }, ZERO(r.days)), h('td', { class: 'num' }, ZERO(r.breakdown_days)), h('td', { class: 'num' }, ZERO(r.hours)),
          h('td', { class: 'num' }, `${q4(r.qty)} ${unitName(r.unit)}`), h('td', { class: 'num' }, `${N(r.rate)} / ${unitName(r.unit)}`),
          h('td', { class: 'num' }, r.billed ? 'بفاتورة' : N(r.amount))))),
        h('tfoot', {},
          h('tr', {}, h('td', { colspan: 7 }, 'إجمالي الإيجار الداخلي'), h('td', { class: 'num' }, N(total))),
          drv ? h('tr', {}, h('td', { colspan: 7 }, 'يُخصم: تكلفة السائقين المشمولة في سعر المعدات (رواتبهم محمّلة على المشروع)'), h('td', { class: 'num' }, `(${N(drv)})`)) : null,
          h('tr', {}, h('td', { colspan: 7 }, 'الصافي على المشروع'), h('td', { class: 'num' }, N(net)))))),
      rows.some((r) => r.billed) ? h('div', { class: 'ic-note' }, '«بفاتورة»: على المعدة فاتورة فعلية بين الشركات، فلا تُحمَّل في هذا البيان.') : null,
      h('div', { class: 'ic-words' }, h('b', {}, 'الصافي كتابةً: '), net > 0 ? amountInWords(net) : 'صفر'));
    return { body, net, total, drv, g, m, ref };
  };

  const go = frame(el, [coSel, h('span', {}, 'الشهر'), monthIn], async (out) => {
    const m = monthIn.value || ym(today());
    const [ch, ts] = await Promise.all([
      rpc('equipment_charges', { p_companies: [co], p_from: monthStart(m), p_to: monthEnd(m), p_side: 'project' }, 'accounting'),
      core.from('equipment_timesheets').select('id, breakdown_days').eq('month', monthStart(m)).eq('company_id', co).eq('status', 'active')]);
    if (ts.error) throw new Error(ts.error.message);
    const brk = new Map((ts.data || []).map((x) => [x.id, Number(x.breakdown_days) || 0]));
    const groups = new Map();
    for (const r of ch) {
      r.breakdown_days = brk.get(r.id) || 0;
      const g = groups.get(r.project_id) || { project_id: r.project_id, project_code: r.project_code, project_name: r.project_name, rows: [] };
      g.rows.push(r); groups.set(r.project_id, g);
    }
    const blocks = [...groups.values()].sort((a, b) => (a.project_code < b.project_code ? -1 : 1)).map((g) => block(g, m));
    const tot = blocks.reduce((s, b) => s + b.net, 0);
    out.append(
      h('div', { class: 'kpis' }, kpiBox('المشاريع', String(blocks.length)), kpiBox('أسطر المعدات', String(ch.length)), kpiBox('إجمالي الصافي على المشاريع', N(tot))),
      blocks.length ? '' : h('div', { class: 'card card-pad' }, h('div', { class: 'empty' }, `لا يوجد تايم شيت لمعدات مملوكة على مشاريع ${state.companyName(co)} في ${m}`)),
      ...blocks.map((b) => h('div', { class: 'card', style: { marginBottom: '12px' } },
        h('div', { class: 'toolbar' }, h('strong', {}, `${b.g.project_code} — ${b.g.project_name}`), h('span', { class: 'help' }, `الصافي ${N(b.net)}`), h('div', { class: 'grow' }),
          h('button', { class: 'btn sm', onclick: () => printBlocks([b], 'm') }, 'طباعة هذا المشروع')),
        h('div', { class: 'card-pad' }, b.body))));
    const head = ['المشروع', 'المعدة', 'شركة المعدة', 'أيام الموقع', 'العطل', 'الساعات', 'الوحدة', 'الكمية', 'السعر الداخلي', 'المبلغ', 'بفاتورة', 'السائق المشمول'];
    const aoa = [head];
    for (const b of blocks) {
      for (const r of b.g.rows) aoa.push([`${b.g.project_code} — ${b.g.project_name}`, `${r.equipment_code} — ${r.equipment_name}`, state.companyName(r.eq_company_id),
        Number(r.days), Number(r.breakdown_days), Number(r.hours), unitName(r.unit), Number(r.qty), Number(r.rate), Number(r.amount), r.billed ? 'نعم' : '', Number(r.driver_cost)]);
      aoa.push([`الصافي على ${b.g.project_code}`, '', '', '', '', '', '', '', '', b.net, '', '']);
    }
    return { name: `المطالبات الداخلية ${state.companyName(co)} ${m}`, aoa,
      printFn: ({ fs }) => (blocks.length ? printBlocks(blocks, fs) : toast('لا توجد مطالبات للطباعة في هذا الشهر', '')) };
  });
  go();
}

// =====================================================================
// ملف المعدة (ملاحظة 41): تاريخ المعدة كاملًا حتى التاريخ المختار — بياناتها، والإهلاك والقيمة الدفترية سنة بسنة،
//   والمكان والتشغيل شهرًا بشهر، وعقود التأجير، والقيود عليها، وربح كل سنة (من قائمة دخل القسم) — عرض وطباعة فقط
// =====================================================================
let fileEq = null;   // معدة مطلوب فتح ملفها من شاشة أخرى
const openFile = (id) => { fileEq = id; location.hash = '#/equipment/file'; };
const LIFE = { active: 'في الخدمة', returned: 'مرتجعة للمورد', sold: 'مباعة' };
const YEARS_MAX = 10;

async function renderFile(el) {
  el.replaceChildren(h('div', { class: 'empty' }, 'جارٍ التحميل…'));
  const { data: eqData, error } = await core.from('equipment').select('*').neq('status', 'cancelled').order('code');
  if (error) { el.replaceChildren(h('div', { class: 'notice bad' }, error.message)); return; }
  const eqs = eqData || [];
  const eqById = new Map(eqs.map((x) => [x.id, x]));
  const first = fileEq && eqById.has(fileEq) ? fileEq : null; fileEq = null;
  const pick = combo({ options: eqs.map(opt), listKey: 'eq-file', value: first, placeholder: 'اختر المعدة', onChange: () => go() });
  Object.assign(pick.el.style, { width: '320px', maxWidth: '100%' });
  const toIn = h('input', { class: 'input', type: 'date', value: today(), style: { width: 'auto' } });
  const go = frame(el, [h('span', {}, 'المعدة'), pick.el, h('span', {}, 'حتى'), toIn, h('span', { class: 'help' }, 'الطباعة الطولية على ورق الشركة، والعرضية برأس التقارير')], async (out) => {
    const id = pick.id;
    if (!id) { out.append(h('div', { class: 'card card-pad' }, h('div', { class: 'empty' }, 'اختر المعدة لعرض ملفها كاملًا'))); return null; }
    const q = eqById.get(id); const to = toIn.value || today(); const owned = q.ownership === 'owned';
    const [asR, rates, tsR, rentR, useR, lines, proj, accum, supR] = await Promise.all([
      core.from('equipment_assets').select('*').eq('equipment_id', id).neq('status', 'cancelled').maybeSingle(),
      rpc('equipment_rates', { p_date: to }).catch(() => []),
      core.from('equipment_timesheets').select('*').eq('equipment_id', id).eq('status', 'active').lte('month', to).order('month'),
      core.from('v_equipment_rentals').select('*').eq('equipment_id', id).neq('status', 'cancelled').order('start_date'),
      core.from('v_equipment_rental_usage').select('*').eq('equipment_id', id).eq('status', 'active').lte('month', to).order('month'),
      rpc('analysis_lines_party', { p_kind: 'equipment', p_id: id, p_companies: null, p_from: null, p_to: to }, 'accounting')
        .catch(() => rpc('analysis_lines', { p_kind: 'equipment', p_id: id, p_companies: null, p_from: null, p_to: to }, 'accounting')),
      owned ? rpc('depreciation_projection', { p_company: q.company_id }, 'accounting').catch(() => []) : [],
      owned ? rpc('eq_accum', { p_equipment: id, p_date: to }).catch(() => null) : null,
      q.supplier_party_id ? core.from('parties').select('code, name').eq('id', q.supplier_party_id).maybeSingle() : { data: null }]);
    for (const r of [asR, tsR, rentR, useR]) if (r.error) throw new Error(r.error.message);
    const asset = asR.data; const ts = tsR.data || []; const rents = rentR.data || []; const uses = useR.data || [];
    const rate = (rates || []).find((x) => x.equipment_id === id);
    const pjIds = [...new Set(ts.map((t) => t.project_id))];
    const yOf = (d) => Number(String(d).slice(0, 4));
    const yTo = yOf(to);
    const seen = [asset?.purchase_date, q.start_date, ts[0]?.month, uses[0]?.month, rents[0]?.start_date, ...lines.map((l) => l.entry_date)].filter(Boolean).map(yOf).filter((y) => y <= yTo);
    const yFrom = Math.max(seen.length ? Math.min(...seen) : yTo, yTo - YEARS_MAX + 1);
    const years = []; for (let y = yFrom; y <= yTo; y++) years.push(y);
    const [pjR, ...divs] = await Promise.all([
      pjIds.length ? core.from('projects').select('id, code, name').in('id', pjIds) : Promise.resolve({ data: [] }),
      ...years.map((y) => rpc('equipment_division', { p_companies: null, p_from: `${y}-01-01`, p_to: y === yTo ? to : `${y}-12-31` }, 'accounting')
        .then((rs) => rs.find((r) => r.equipment_id === id) || null).catch(() => null))]);
    const pjName = new Map((pjR.data || []).map((p) => [p.id, `${p.code} — ${p.name}`]));
    const K = ['days_on', 'breakdown', 'hours', 'ext_revenue', 'int_revenue', 'subhire_cost', 'op_costs', 'driver_cost', 'depreciation', 'overhead', 'profit'];
    const yr = years.map((y, i) => ({ y, ...Object.fromEntries(K.map((k) => [k, Number(divs[i]?.[k]) || 0])) }));
    const tot = Object.fromEntries(K.map((k) => [k, r2(yr.reduce((s, r) => s + r[k], 0))]));
    const cost = Number(asset?.purchase_cost) || 0;
    const nbv = owned && asset && accum !== null ? r2(cost - Number(accum)) : null;
    const sched = (proj || []).filter((x) => x.equipment_id === id);
    let cum = 0;
    const schedRows = sched.map((x) => { cum = r2(cum + Number(x.amount)); return { yr: x.yr, amount: Number(x.amount), cum, nbv: r2(cost - cum) }; }).filter((x) => x.amount || x.yr <= yTo);
    const monthly = asset && Number(asset.life_years) ? r2((cost - Number(asset.salvage_value || 0)) / (Number(asset.life_years) * 12)) : null;
    const endLife = asset?.purchase_date && Number(asset.life_years) ? (() => { const d = new Date(asset.purchase_date + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + Math.ceil(Number(asset.life_years) * 12)); d.setUTCDate(0); return d.toISOString().slice(0, 10); })() : null;

    // سجل المكان شهرًا بشهر: من التايم شيت (المشاريع) واستخدام عقود التأجير (العملاء)
    const loc = new Map();
    const addLoc = (m, text, d, b) => { const x = loc.get(m) || { m, where: [], days: 0, brk: 0 }; x.where.push(text); x.days += d; x.brk += b; loc.set(m, x); };
    ts.forEach((t) => addLoc(t.month.slice(0, 7), `على المشروع: ${pjName.get(t.project_id) || ''}`, Number(t.days) || 0, Number(t.breakdown_days) || 0));
    uses.forEach((u) => addLoc(u.month.slice(0, 7), `عند العميل: ${u.party_name} (${u.contract_no})`, Number(u.days) || 0, Number(u.breakdown_days) || 0));
    const locRows = [...loc.values()].sort((a, b) => (a.m < b.m ? -1 : 1));

    const rev = lines.filter((x) => x.account_type === 'revenue');
    const ex = lines.filter((x) => x.account_type === 'expense' && !x.project_name);
    const pex = lines.filter((x) => x.account_type === 'expense' && x.project_name);
    const sum = (list) => r2(list.reduce((s, x) => s + Number(x.amount), 0));
    const byAcc = new Map();
    ex.forEach((x) => { const k = `${x.account_code} — ${x.account_name}`; const a = byAcc.get(k) || { k, n: 0, amt: 0 }; a.n++; a.amt += Number(x.amount); byAcc.set(k, a); });

    const sec = (t, help) => h('div', { class: 'eqf-sec' }, t, help ? h('span', { class: 'help', style: { fontWeight: 400, marginInlineStart: '8px' } }, help) : '');
    const tbl = (head, rows, foot, numFrom = 1) => h('div', { class: 'table-wrap' }, h('table', { class: 'grid report' },
      h('thead', {}, h('tr', {}, head.map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: head.length, class: 'empty' }, 'لا يوجد'))),
      foot && rows.length ? h('tfoot', {}, h('tr', {}, foot.map((c, i) => (i < numFrom ? h('td', {}, c) : h('td', { class: 'num' }, c))))) : null));
    const td = (v, cls) => h('td', cls ? { class: cls } : {}, v);
    const lineRows = (list, withProject) => list.map((x) => h('tr', { onclick: () => x.entry_id && openEntry(x.entry_id), title: 'فتح القيد' },
      td(fmt.date(x.entry_date)), td(x.entry_ref || '', 'ltr'), td(`${x.account_code} — ${x.account_name}`), td(x.party_name || ''), td(x.description || ''),
      withProject ? td(x.project_name || '') : null, td(N(x.amount), 'num')));
    const lineHead = (withProject) => ['التاريخ', 'القيد', 'الحساب', 'الطرف', 'البيان', ...(withProject ? ['المشروع'] : []), 'المبلغ'];
    const lineFoot = (list, withProject) => ['الإجمالي', ...Array(withProject ? 5 : 4).fill(''), N(sum(list))];
    const kv = (k, v) => (v === null || v === undefined || v === '' ? null : [h('dt', {}, k), h('dd', {}, v)]);
    const profitLife = tot.profit;
    const root = h('div', {},
      h('div', { class: 'card card-pad', style: { marginBottom: '12px' } },
        h('div', { class: 'eqf-sec', style: { marginTop: 0 } }, `${q.code} — ${q.name}`),
        h('dl', { class: 'kv kv2' }, ...[
          kv('النوع', q.kind === 'vehicle' ? 'سيارة' : 'معدة'),
          kv('الملكية', owned ? 'مملوكة' : `مستأجرة${supR.data ? ' من ' + supR.data.name : ''}`),
          kv('الشركة', state.companyName(q.company_id)),
          kv('الوضع', LIFE[q.lifecycle] || q.lifecycle || ''),
          kv('رقم اللوحة', q.plate_no), kv('الرقم التسلسلي', q.serial_no),
          kv('تاريخ الدخول', q.start_date ? fmt.date(q.start_date) : null), kv('تاريخ الخروج', q.end_date ? fmt.date(q.end_date) : null),
          owned ? kv('تاريخ الشراء', asset?.purchase_date ? fmt.date(asset.purchase_date) : 'غير مُدخل') : null,
          owned && asset ? kv('تكلفة الشراء', N(cost)) : null,
          owned && asset ? kv('قيمة الخردة', N(asset.salvage_value || 0)) : null,
          owned && asset ? kv('العمر الإنتاجي', `${q4(asset.life_years)} سنة${endLife ? ' — ينتهي ' + fmt.date(endLife) : ''}`) : null,
          monthly !== null ? kv('الإهلاك الشهري', N(monthly)) : null,
          nbv !== null ? kv(`مجمع الإهلاك حتى ${fmt.date(to)}`, N(accum)) : null,
          nbv !== null ? kv(`القيمة الدفترية في ${fmt.date(to)}`, N(nbv)) : null,
          rate ? kv('السعر الداخلي الحالي', `${N(rate.amount)} / ${unitName(rate.unit)}`) : null,
          kv('ملاحظات', q.notes)].filter(Boolean).flat())),
      h('div', { class: 'kpis' },
        kpiBox('أيام التشغيل', N(Math.max(tot.days_on - tot.breakdown, 0))), kpiBox('أيام العطل', N(tot.breakdown)),
        kpiBox('الإيراد (عملاء + داخلي)', N(tot.ext_revenue + tot.int_revenue)),
        kpiBox('التكاليف', N(tot.ext_revenue + tot.int_revenue - profitLife)), kpiBox('الربح', N(profitLife)),
        nbv !== null ? kpiBox('القيمة الدفترية', N(nbv)) : ''),
      h('div', { class: 'card card-pad' },
        sec('ملخص سنة بسنة: التشغيل والإيراد', years.length < (yTo - (seen.length ? Math.min(...seen) : yTo) + 1) ? `آخر ${YEARS_MAX} سنوات` : 'من «قائمة دخل القسم» لكل سنة'),
        tbl(['السنة', 'أيام التشغيل', 'العطل', 'الساعات', 'إيراد العملاء', 'الإيراد الداخلي', 'إجمالي الإيراد'],
          yr.map((r) => h('tr', { style: { cursor: 'default' } }, td(String(r.y)), td(ZERO(Math.max(r.days_on - r.breakdown, 0)), 'num'), td(ZERO(r.breakdown), 'num'), td(ZERO(r.hours), 'num'),
            td(ZERO(r.ext_revenue), 'num'), td(ZERO(r.int_revenue), 'num'), td(N(r.ext_revenue + r.int_revenue), 'num'))),
          ['الإجمالي', N(Math.max(tot.days_on - tot.breakdown, 0)), N(tot.breakdown), N(tot.hours), N(tot.ext_revenue), N(tot.int_revenue), N(tot.ext_revenue + tot.int_revenue)]),
        sec('ملخص سنة بسنة: التكاليف والربح'),
        tbl(['السنة', 'إيجار المورد', 'التشغيل والصيانة', 'السائق', 'الإهلاك', 'المصاريف العامة', 'إجمالي التكاليف', 'الربح'],
          yr.map((r) => h('tr', { style: { cursor: 'default' } }, td(String(r.y)), td(ZERO(r.subhire_cost), 'num'), td(ZERO(r.op_costs), 'num'), td(ZERO(r.driver_cost), 'num'),
            td(ZERO(r.depreciation), 'num'), td(ZERO(r.overhead), 'num'), td(N(r.ext_revenue + r.int_revenue - r.profit), 'num'), td(N(r.profit), neg(r.profit)))),
          ['الإجمالي', N(tot.subhire_cost), N(tot.op_costs), N(tot.driver_cost), N(tot.depreciation), N(tot.overhead), N(tot.ext_revenue + tot.int_revenue - tot.profit), N(tot.profit)]),
        owned ? sec('جدول الإهلاك والقيمة الدفترية', 'السنوات بعد التاريخ المختار متوقعة') : '',
        owned ? (asset ? tbl(['السنة', 'الإهلاك', 'مجمع الإهلاك', 'القيمة الدفترية آخر السنة'],
          schedRows.map((r) => h('tr', { class: r.yr > yTo ? 'future' : '', style: { cursor: 'default' } }, td(String(r.yr) + (r.yr > yTo ? ' (متوقع)' : '')), td(N(r.amount), 'num'), td(N(r.cum), 'num'), td(N(r.nbv), 'num'))),
          ['الإجمالي', N(cum), '', '']) : h('div', { class: 'notice' }, 'بيانات الأصل غير مُدخلة — أدخلها من «الإهلاك وبيانات الأصول»')) : '',
        sec('سجل المكان شهرًا بشهر'),
        tbl(['الشهر', 'المكان', 'الأيام', 'العطل'], locRows.map((r) => h('tr', { style: { cursor: 'default' } }, td(r.m, 'ltr'), td(r.where.join(' • ')), td(ZERO(r.days), 'num'), td(ZERO(r.brk), 'num'))),
          ['الإجمالي', '', N(locRows.reduce((s, r) => s + r.days, 0)), N(locRows.reduce((s, r) => s + r.brk, 0))], 2),
        owned ? sec('التشغيل على المشاريع (التايم شيت)') : '',
        owned ? tbl(['الشهر', 'المشروع', 'أيام الموقع', 'العطل', 'الساعات', 'الكمية', 'السعر', 'المبلغ', 'السائق المشمول'],
          ts.map((t) => h('tr', { style: { cursor: 'default' } }, td(t.month.slice(0, 7), 'ltr'),
            td([pjName.get(t.project_id) || '', t.company_id !== q.company_id ? h('small', { class: 'muted' }, ` (على ${state.companyName(t.company_id)})`) : '']),
            td(ZERO(t.days), 'num'), td(ZERO(t.breakdown_days), 'num'), td(ZERO(t.hours), 'num'), td(`${q4(t.qty)} ${unitName(t.unit)}`, 'num'), td(`${N(t.rate)} / ${unitName(t.unit)}`, 'num'),
            td(t.billed ? 'بفاتورة' : N(t.amount), 'num'), td(t.driver_on_equipment ? ZERO(t.driver_cost) : '', 'num'))),
          ['الإجمالي', '', N(ts.reduce((s, t) => s + Number(t.days), 0)), N(ts.reduce((s, t) => s + Number(t.breakdown_days || 0), 0)), N(ts.reduce((s, t) => s + Number(t.hours), 0)), '', '',
            N(ts.reduce((s, t) => s + (t.billed ? 0 : Number(t.amount)), 0)), N(ts.reduce((s, t) => s + (t.driver_on_equipment ? Number(t.driver_cost) : 0), 0))], 2) : '',
        sec('عقود التأجير للعملاء'),
        tbl(['العقد', 'العميل', 'من', 'إلى', 'السعر', 'يشمل', 'الحالة'],
          rents.map((r) => h('tr', { style: { cursor: 'default' } }, td(r.contract_no, 'ltr'), td(r.party_name), td(fmt.date(r.start_date)), td(r.end_date ? fmt.date(r.end_date) : 'مفتوح'),
            td(`${N(r.rate)} / ${unitName(r.unit)}`, 'num'), td([r.includes_operator && 'السائق', r.includes_fuel && 'الوقود'].filter(Boolean).join(' و') || '—'), td(r.is_current ? 'سارٍ' : 'منتهٍ')))),
        uses.length ? sec('استخدام العقود شهرًا بشهر') : '',
        uses.length ? tbl(['الشهر', 'العقد', 'العميل', 'الأيام', 'العطل', 'الساعات', 'الكمية', 'المبلغ', 'الفاتورة'],
          uses.map((u) => h('tr', { style: { cursor: 'default' } }, td(u.month.slice(0, 7), 'ltr'), td(u.contract_no, 'ltr'), td(u.party_name), td(ZERO(u.days), 'num'), td(ZERO(u.breakdown_days), 'num'),
            td(ZERO(u.hours), 'num'), td(`${q4(u.qty)} ${unitName(u.unit)}`, 'num'), td(N(u.amount), 'num'), td(u.billed ? u.draft_no || 'مفوتر' : 'غير مفوتر'))),
          ['الإجمالي', '', '', N(uses.reduce((s, u) => s + Number(u.days), 0)), N(uses.reduce((s, u) => s + Number(u.breakdown_days || 0), 0)), N(uses.reduce((s, u) => s + Number(u.hours || 0), 0)), '',
            N(uses.reduce((s, u) => s + Number(u.amount), 0)), ''], 3) : '',
        sec('الإيرادات من القيود', 'فواتير التأجير وغيرها عليها المعدة'),
        tbl(lineHead(false), lineRows(rev, false), lineFoot(rev, false), 5),
        sec(owned ? 'المصاريف على المعدة' : 'إيجار المورد وغيره على المعدة', 'بلا مشروع — تدخل في ربح المعدة'),
        byAcc.size > 1 ? tbl(['الحساب', 'عدد الأسطر', 'الإجمالي'], [...byAcc.values()].sort((a, b) => b.amt - a.amt).map((a) => h('tr', { style: { cursor: 'default' } }, td(a.k), td(String(a.n), 'num'), td(N(a.amt), 'num'))),
          ['الإجمالي', String(ex.length), N(sum(ex))]) : '',
        tbl(lineHead(false), lineRows(ex, false), lineFoot(ex, false), 5),
        sec('للعلم: مصاريف عليها المعدة والمشروع', 'محسوبة على المشروع ولا تدخل في ربح المعدة'),
        tbl(lineHead(true), lineRows(pex, true), lineFoot(pex, true), 6)));
    out.append(root);

    // Excel: الأقسام متتالية في ورقة واحدة
    const aoa = [[`ملف المعدة: ${q.code} — ${q.name}`, `حتى ${to}`], [],
      ['الشركة', state.companyName(q.company_id)], ['الملكية', owned ? 'مملوكة' : 'مستأجرة'], ['الوضع', LIFE[q.lifecycle] || ''],
      ...(owned && asset ? [['تاريخ الشراء', asset.purchase_date], ['تكلفة الشراء', cost], ['الخردة', Number(asset.salvage_value || 0)], ['العمر (سنوات)', Number(asset.life_years)]] : []),
      ...(nbv !== null ? [['مجمع الإهلاك', Number(accum)], ['القيمة الدفترية', nbv]] : []), [],
      ['ملخص سنة بسنة'], ['السنة', 'أيام التشغيل', 'العطل', 'الساعات', 'إيراد العملاء', 'الإيراد الداخلي', 'إيجار المورد', 'التشغيل والصيانة', 'السائق', 'الإهلاك', 'المصاريف العامة', 'الربح'],
      ...yr.map((r) => [r.y, Math.max(r.days_on - r.breakdown, 0), r.breakdown, r.hours, r.ext_revenue, r.int_revenue, r.subhire_cost, r.op_costs, r.driver_cost, r.depreciation, r.overhead, r.profit]), [],
      ...(owned && schedRows.length ? [['جدول الإهلاك'], ['السنة', 'الإهلاك', 'المجمع', 'القيمة الدفترية'], ...schedRows.map((r) => [r.yr, r.amount, r.cum, r.nbv]), []] : []),
      ['سجل المكان'], ['الشهر', 'المكان', 'الأيام', 'العطل'], ...locRows.map((r) => [r.m, r.where.join(' • '), r.days, r.brk]), [],
      ...(ts.length ? [['التايم شيت'], ['الشهر', 'المشروع', 'الشركة المتحمّلة', 'أيام الموقع', 'العطل', 'الساعات', 'الوحدة', 'الكمية', 'السعر', 'المبلغ', 'بفاتورة', 'السائق المشمول'],
        ...ts.map((t) => [t.month.slice(0, 7), pjName.get(t.project_id) || '', state.companyName(t.company_id), Number(t.days), Number(t.breakdown_days || 0), Number(t.hours), unitName(t.unit),
          Number(t.qty), Number(t.rate), t.billed ? 0 : Number(t.amount), t.billed ? 'نعم' : '', t.driver_on_equipment ? Number(t.driver_cost) : 0]), []] : []),
      ...(uses.length ? [['استخدام عقود التأجير'], ['الشهر', 'العقد', 'العميل', 'الأيام', 'العطل', 'الساعات', 'الكمية', 'المبلغ', 'الفاتورة'],
        ...uses.map((u) => [u.month.slice(0, 7), u.contract_no, u.party_name, Number(u.days), Number(u.breakdown_days || 0), Number(u.hours || 0), Number(u.qty), Number(u.amount), u.billed ? u.draft_no || 'مفوتر' : 'غير مفوتر']), []] : []),
      ['القيود على المعدة'], ['النوع', 'التاريخ', 'القيد', 'الحساب', 'الطرف', 'البيان', 'المشروع', 'المبلغ'],
      ...[...rev.map((x) => ['إيراد', x]), ...ex.map((x) => ['مصروف على المعدة', x]), ...pex.map((x) => ['للعلم: على المشروع', x])]
        .map(([k, x]) => [k, x.entry_date, x.entry_ref || '', `${x.account_code} — ${x.account_name}`, x.party_name || '', x.description || '', x.project_name || '', Number(x.amount)])];
    const title = `ملف المعدة: ${q.code} — ${q.name}`; const period = `حتى ${fmt.date(to)}`;
    return { name: `ملف المعدة ${q.code} ${to}`, aoa,
      printFn: ({ orient, fs }) => (orient === 'landscape' ? printReport(root, { title, company: q.company_id, period, orient, fs })
        : printLetterhead(q.company_id, [{ title, period, body: root }], { fs, docTitle: `ملف المعدة ${q.code} ${to}` })) };
  });
  toIn.addEventListener('change', () => go());
  go();
}

export default {
  code: 'equipment',
  title: 'المعدات',
  tabs: [
    { path: 'timesheet', title: 'التايم شيت الشهري', group: 'التشغيل', wide: true, subtitle: 'أيام وجود كل معدة مملوكة في كل مشروع وأيام عطلها وساعاتها، وتكلفتها بالسعر الداخلي على المشروع', render: renderTimesheet },
    { path: 'rentals', title: 'عقود التأجير', group: 'التشغيل', wide: true, subtitle: 'تأجير المعدات للعملاء (مملوكة أو معاد تأجيرها): العقود، والاستخدام الشهري، ومسودة فاتورة كل عميل', render: renderRentals },
    { path: 'fleet', title: 'لوحة الأسطول', group: 'التشغيل', wide: true, subtitle: 'مكان كل معدة في الشهر (عند عميل أو على مشروع) وأيام تشغيلها وعطلها وصافي قيمتها', render: renderFleet },
    { path: 'profit', title: 'قائمة دخل القسم', group: 'التقارير', wide: true, subtitle: 'إيراد القسم (من العملاء ومن المشاريع) وتكاليفه (إعادة التأجير، التشغيل، السائق، الإهلاك، المصاريف العامة) وربح كل معدة', render: renderDivision, visible: () => state.can('accounting', 1) },
    { path: 'file', title: 'ملف المعدة', group: 'التقارير', wide: true, subtitle: 'تاريخ المعدة كاملًا: بياناتها، والإهلاك والقيمة الدفترية، والمكان والتشغيل شهرًا بشهر، والتأجير، والقيود، وربح كل سنة — للطباعة على ورق الشركة', render: renderFile },
    { path: 'claims', title: 'المطالبة الداخلية للمشاريع', group: 'التقارير', wide: true, subtitle: 'بيان شهري لكل مشروع بإيجار المعدات المملوكة من التايم شيت بالسعر الداخلي — للطباعة وإرساله لمدير المشروع، بلا قيود', render: renderClaims },
    { path: 'depreciation', title: 'الإهلاك وبيانات الأصول', group: 'الأصول', wide: true, subtitle: 'تاريخ الشراء والسعر والخردة والعمر لكل معدة، ومطابقتها مع الدفاتر، وقيد الإهلاك الشهري المقترح، وإعدادات القسم', render: renderDepreciation },
    { path: 'projection', title: 'الإهلاك المتوقع', group: 'الأصول', wide: true, subtitle: 'إهلاك كل معدة سنة بسنة حتى نهاية عمرها، والتحقق أن إجماليه يساوي التكلفة − الخردة', render: renderProjection },
  ],
};
