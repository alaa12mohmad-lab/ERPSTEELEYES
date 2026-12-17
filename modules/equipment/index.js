// قسم المعدات — المرحلة (أ) (ملاحظة 31): التايم شيت الشهري، ربحية المعدات، الإهلاك وبيانات الأصول
//   القاعدة: السطر الذي عليه مشروع يُحسب على المشروع، والذي عليه معدة فقط يُحسب على المعدة،
//   والذي عليه الاثنان على المشروع ويظهر للمعدة للعلم. التحميل الداخلي (التايم شيت) عرض في التقارير فقط بلا قيود.
//   المعدات المستأجرة من الخارج ليست هنا: تُحمَّل على المشروع مباشرة من القيود.
import { core, acc, rpc } from '../../shared/sb.js';
import { h, fmt, modal, toast, confirmDialog } from '../../shared/ui.js';
import { state } from '../../shared/state.js';
import { combo } from '../../shared/combo.js';
import { hbars } from '../../shared/charts.js';
import { companySelect, today } from '../accounting/lookups.js';
import { frame, N, neg } from '../accounting/reports.js';

const UNITS = [['hour', 'ساعة'], ['day', 'يوم'], ['month', 'شهر']];
const unitName = (u) => (UNITS.find((x) => x[0] === u) || ['', ''])[1];
const opt = (x) => ({ id: x.id, code: x.code || '', name: x.name, label: `${x.code ? x.code + ' — ' : ''}${x.name}`, row: x });
const num = (v) => { const n = Number(String(v ?? '').replace(/,/g, '').trim()); return isFinite(n) ? n : 0; };
const r2 = (n) => Math.round(n * 100) / 100;
const ym = (d) => d.slice(0, 7);
const monthStart = (m) => m + '-01';
const monthEnd = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const daysIn = (m) => Number(monthEnd(m).slice(8, 10));
const prevMonth = (m) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 2, 1)); return d.toISOString().slice(0, 7); };
const companiesArg = () => (state.allCompaniesSelected() ? null : state.selectedCompanies);
const ZERO = (v) => (Number(v) ? N(v) : '');

// =====================================================================
// التايم شيت الشهري
// =====================================================================
function renderTimesheet(el) {
  const canEdit = state.can('equipment', 2);
  const monthIn = h('input', { class: 'input', type: 'month', value: ym(today()), style: { width: 'auto' } });
  const out = h('div');
  const saveBtn = h('button', { class: 'btn primary', disabled: !canEdit, onclick: () => save() }, 'حفظ');
  const addBtn = h('button', { class: 'btn', disabled: !canEdit, onclick: () => { rows.push(blank()); draw(); } }, '+ سطر');
  const copyBtn = h('button', { class: 'btn', disabled: !canEdit, onclick: () => copyPrev(), title: 'نفس المعدات والمشاريع والأسعار من الشهر السابق، من غير أيام ولا ساعات' }, 'نسخ من الشهر السابق');
  const refBtn = h('button', { class: 'btn', disabled: !canEdit, onclick: () => fromReports(), title: 'إضافة المعدات المسجلة في التقارير اليومية للمشاريع بساعاتها' }, 'إضافة من التقارير اليومية');
  el.replaceChildren(
    h('div', { class: 'card', style: { marginBottom: '12px' } },
      h('div', { class: 'toolbar' }, h('label', {}, 'الشهر '), monthIn, h('div', { class: 'grow' }), addBtn, copyBtn, refBtn, saveBtn),
      h('p', { class: 'help', style: { margin: '8px 0 0' } },
        'لكل معدة مملوكة اشتغلت على مشروع: الأيام والساعات والسعر الداخلي، والتكلفة بتنزل على المشروع في التقارير (من غير قيود). ',
        '«بفاتورة» = عليها فاتورة فعلية بين الشركات، فمفيش تحميل داخلي. «السواق على المعدة» = تكلفته تتشال من المشروع وتتحط على المعدة. ',
        'المعدات المستأجرة من برا مش هنا — بتتحمّل على المشروع من القيود.')),
    out);

  let lk = null; let rows = []; let month = monthIn.value;
  const blank = () => ({ equipment_id: null, project_id: null, company_id: null, days: '', hours: '', unit: 'hour', rate: '', billed: false, driver_on_equipment: false, driver_cost: '', notes: '', _dirty: true });
  const qtyOf = (r) => (r.unit === 'hour' ? num(r.hours) : r.unit === 'day' ? num(r.days) : (num(r.days) > 0 ? Math.round(num(r.days) / daysIn(month) * 10000) / 10000 : 1));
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
      rows = ts.data.map((t) => ({ ...t, days: String(Number(t.days) || ''), hours: String(Number(t.hours) || ''), rate: String(Number(t.rate)), driver_cost: Number(t.driver_cost) ? String(Number(t.driver_cost)) : '', notes: t.notes || '', _dirty: false }));
      draw();
    } catch (e) { out.replaceChildren(h('div', { class: 'notice bad' }, e.message)); }
  }

  const refOf = (r) => lk.refs.find((x) => x.project_id === r.project_id && x.equipment_id === r.equipment_id);

  const footRow = h('tr');
  const projBox = h('div');
  // المجاميع وملخص المشاريع فقط (بدون إعادة رسم الجدول حتى لا يضيع مكان الكتابة)
  function totals() {
    const t = rows.reduce((s, r) => { s.h += num(r.hours); s.d += num(r.days); if (!r.billed) s.c += costOf(r); s.v += r.driver_on_equipment ? num(r.driver_cost) : 0; return s; }, { h: 0, d: 0, c: 0, v: 0 });
    footRow.replaceChildren(h('td', { colspan: 3 }, `${rows.length} سطر`), h('td', { class: 'num' }, ZERO(t.d)), h('td', { class: 'num' }, ZERO(t.h)), h('td', { colspan: 3 }),
      h('td', { class: 'num' }, N(t.c)), h('td', { colspan: 2 }), h('td', { class: 'num' }, ZERO(t.v)), h('td', { colspan: 2 }));
    const perProject = new Map();
    for (const r of rows) if (r.project_id && !r.billed) perProject.set(r.project_id, (perProject.get(r.project_id) || 0) + costOf(r) - (r.driver_on_equipment ? num(r.driver_cost) : 0));
    projBox.replaceChildren(perProject.size ? h('div', { class: 'card', style: { marginTop: '12px' } },
      h('div', { class: 'toolbar' }, h('strong', {}, 'على المشاريع هذا الشهر'), h('span', { class: 'help' }, 'تكلفة المعدات المملوكة ناقص السواق اللي على المعدة — بتظهر في ربحية المشاريع')),
      h('table', { class: 'grid report' }, h('tbody', {}, [...perProject].map(([p, v]) => h('tr', { style: { cursor: 'default' } },
        h('td', {}, lk.pjById.get(p) ? `${lk.pjById.get(p).code} — ${lk.pjById.get(p).name}` : ''), h('td', { class: 'num' }, N(v))))))) : '');
  }

  function draw() {
    const trs = rows.map((r, i) => line(r, i));
    out.replaceChildren(
      h('div', { class: 'card', style: { overflowX: 'auto' } },
        h('table', { class: 'grid je-grid eq-ts' },
          h('thead', {}, h('tr', {}, ['المعدة', 'المشروع', 'الشركة المتحمّلة', 'أيام', 'ساعات', 'التقارير اليومية', 'الوحدة', 'السعر الداخلي', 'التكلفة', 'بفاتورة', 'السواق على المعدة', 'تكلفة السواق', 'ملاحظات', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, trs.length ? trs : h('tr', {}, h('td', { colspan: 14, class: 'empty' }, `لا يوجد تايم شيت لشهر ${month} — أضف سطرًا، أو انسخ من الشهر السابق، أو أضف من التقارير اليومية`))),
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
    const days = inp('days'), hours = inp('hours'), rate = inp('rate'), dcost = inp('driver_cost');
    const unit = h('select', { class: 'input cell-input', disabled: !canEdit }, UNITS.map(([k, t]) => h('option', { value: k, selected: r.unit === k }, t)));
    const billed = h('input', { type: 'checkbox', checked: !!r.billed, disabled: !canEdit });
    const drv = h('input', { type: 'checkbox', checked: !!r.driver_on_equipment, disabled: !canEdit });
    const note = h('input', { class: 'input cell-input', value: r.notes || '', disabled: !canEdit });
    const cost = h('td', { class: 'num' });
    const ref = h('td', { class: 'num muted' });
    const refresh = () => {
      cost.textContent = r.billed ? 'بفاتورة' : N(costOf(r));
      cost.title = r.billed ? 'عليها فاتورة بين الشركات — مفيش تحميل داخلي' : `${qtyOf(r)} ${unitName(r.unit)} × ${N(num(r.rate))}`;
      dcost.disabled = !canEdit || !r.driver_on_equipment;
      const x = r.project_id && r.equipment_id ? refOf(r) : null;
      ref.textContent = x ? `${N(x.hours)} س / ${x.days} يوم` : '';
      ref.title = x ? 'مجموع ساعات المعدة في التقارير اليومية لنفس المشروع في الشهر — للمراجعة' : '';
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
    unit.addEventListener('change', () => { r.unit = unit.value; mark(); refresh(); });
    billed.addEventListener('change', () => { r.billed = billed.checked; mark(); refresh(); totals(); });
    drv.addEventListener('change', () => { r.driver_on_equipment = drv.checked; if (!drv.checked) { r.driver_cost = ''; dcost.value = ''; } mark(); refresh(); totals(); });
    note.addEventListener('input', () => { r.notes = note.value; mark(); });
    const del = h('button', { class: 'btn ghost sm', title: 'حذف السطر', disabled: !canEdit, tabindex: -1, onclick: async () => {
      if (r.id) {
        if (!await confirmDialog('حذف السطر من التايم شيت؟ (بيتسجل في سجل التغييرات)', { ok: 'حذف', danger: true })) return;
        try { await rpc('cancel_equipment_timesheet', { p_id: r.id, p_reason: null }); } catch (e) { toast(e.message, 'bad'); return; }
      }
      rows.splice(i, 1); draw();
    } }, '×');
    refresh();
    tr.append(
      h('td', { style: { minWidth: '190px' } }, eqP.el), h('td', { style: { minWidth: '190px' } }, pjP.el), h('td', {}, coSel),
      h('td', { style: { width: '70px' } }, days), h('td', { style: { width: '80px' } }, hours), ref,
      h('td', {}, unit), h('td', { style: { width: '100px' } }, rate), cost, h('td', { style: { textAlign: 'center' } }, billed),
      h('td', { style: { textAlign: 'center' } }, drv), h('td', { style: { width: '100px' } }, dcost), h('td', { style: { minWidth: '140px' } }, note), h('td', {}, del));
    return tr;
  }

  async function save() {
    const dirty = rows.filter((r) => r._dirty);
    if (!dirty.length) { toast('مفيش تعديلات', ''); return; }
    saveBtn.disabled = true;
    const errs = [];
    for (const r of dirty) {
      if (!r.equipment_id && !r.project_id && !num(r.hours) && !num(r.days)) continue;   // سطر فاضي
      try {
        const id = await rpc('save_equipment_timesheet', { p: {
          id: r.id || null, month: monthStart(month), equipment_id: r.equipment_id, project_id: r.project_id, company_id: r.company_id,
          days: num(r.days), hours: num(r.hours), unit: r.unit, rate: r.rate === '' ? (lk.rates.get(r.equipment_id)?.amount ?? null) : num(r.rate),
          billed: !!r.billed, driver_on_equipment: !!r.driver_on_equipment, driver_cost: num(r.driver_cost), notes: r.notes || null } });
        r.id = id; r._dirty = false;
      } catch (e) { errs.push(e.message); }
    }
    saveBtn.disabled = !canEdit;
    if (errs.length) toast(errs.slice(0, 3).join(' • '), 'bad'); else toast('اتحفظ التايم شيت', 'ok');
    await load();
  }

  async function copyPrev() {
    const pm = prevMonth(month);
    const { data, error } = await core.from('equipment_timesheets').select('*').eq('month', monthStart(pm)).eq('status', 'active');
    if (error) { toast(error.message, 'bad'); return; }
    const have = new Set(rows.map((r) => r.equipment_id + '|' + r.project_id));
    const add = (data || []).filter((t) => !have.has(t.equipment_id + '|' + t.project_id));
    if (!add.length) { toast(`مفيش سطور جديدة في ${pm}`, ''); return; }
    for (const t of add) rows.push({ ...blank(), equipment_id: t.equipment_id, project_id: t.project_id, company_id: t.company_id, unit: t.unit, rate: String(Number(t.rate)),
      billed: t.billed, driver_on_equipment: t.driver_on_equipment, driver_cost: Number(t.driver_cost) ? String(Number(t.driver_cost)) : '' });
    draw(); toast(`اتضاف ${add.length} سطر من ${pm} — اكتب الأيام والساعات واحفظ`, 'ok');
  }

  function fromReports() {
    const have = new Set(rows.map((r) => r.equipment_id + '|' + r.project_id));
    const add = lk.refs.filter((x) => lk.eqById.has(x.equipment_id) && !have.has(x.equipment_id + '|' + x.project_id));
    if (!add.length) { toast('مفيش معدات مملوكة في التقارير اليومية للشهر غير اللي في الجدول', ''); return; }
    for (const x of add) {
      const d = lk.rates.get(x.equipment_id);
      rows.push({ ...blank(), equipment_id: x.equipment_id, project_id: x.project_id, days: String(x.days), hours: String(Number(x.hours)),
        unit: d?.unit || 'hour', rate: d ? String(Number(d.amount)) : '' });
    }
    draw(); toast(`اتضاف ${add.length} سطر من التقارير اليومية — راجعها واحفظ`, 'ok');
  }

  monthIn.addEventListener('change', () => {
    if (rows.some((r) => r._dirty) && !window.confirm('فيه تعديلات مش محفوظة — تغيّر الشهر؟')) { monthIn.value = month; return; }
    load();
  });
  load();
}

// =====================================================================
// ربحية المعدات
// =====================================================================
function renderProfit(el) {
  const d0 = today();
  const from = h('input', { class: 'input', type: 'date', value: d0.slice(0, 8) + '01', style: { width: 'auto' } });
  const to = h('input', { class: 'input', type: 'date', value: d0, style: { width: 'auto' } });
  const go = frame(el, [h('span', { class: 'help' }, 'الشركات المالكة حسب اختيارك أعلى الشاشة'), h('span', {}, 'من'), from, h('span', {}, 'إلى'), to], async (out) => {
    const rows = await rpc('equipment_profit', { p_companies: companiesArg(), p_from: from.value || null, p_to: to.value || null }, 'accounting');
    const t = rows.reduce((s, r) => { ['hours', 'ext_revenue', 'int_revenue', 'expenses', 'driver_cost', 'depreciation_calc', 'profit', 'project_expenses'].forEach((k) => { s[k] = (s[k] || 0) + Number(r[k]); }); return s; }, {});
    const missing = rows.filter((r) => !r.has_asset_data).length;
    const active = rows.filter((r) => Number(r.hours) || Number(r.ext_revenue) || Number(r.int_revenue) || Number(r.expenses) || Number(r.depreciation_calc));
    const perHour = (r) => (Number(r.hours) ? N((Number(r.expenses) + Number(r.driver_cost) + Number(r.depreciation_calc)) / Number(r.hours)) : '');
    out.append(
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi main' }, h('small', {}, 'ربح المعدات'), h('b', { class: Number(t.profit) < 0 ? 'bad' : '' }, N(t.profit || 0)), h('span', {}, `${rows.length} معدة وسيارة مملوكة`)),
        h('div', { class: 'kpi' }, h('small', {}, 'الإيراد (فواتير + داخلي)'), h('b', {}, N((t.ext_revenue || 0) + (t.int_revenue || 0)))),
        h('div', { class: 'kpi' }, h('small', {}, 'ساعات التشغيل'), h('b', {}, N(t.hours || 0))),
        missing ? h('div', { class: 'kpi' }, h('small', {}, 'بيانات أصل ناقصة'), h('b', { class: 'bad' }, String(missing)), h('span', {}, 'الإهلاك مش محسوب لها')) : ''),
      active.length > 1 ? h('div', { class: 'card an-rank' }, h('div', { class: 'toolbar' }, h('strong', {}, 'ربح كل معدة'), h('span', { class: 'help' }, 'اضغط على المعدة في الجدول للتفاصيل')),
        hbars([...active].sort((a, b) => Number(b.profit) - Number(a.profit)).map((r) => ({ label: `${r.code} — ${r.name}`, value: Number(r.profit),
          sub: `إيراد ${N(Number(r.ext_revenue) + Number(r.int_revenue))} — تكلفة ${N(Number(r.expenses) + Number(r.driver_cost) + Number(r.depreciation_calc))}` })), { max: 15 })) : '',
      h('div', { class: 'card' }, h('div', { class: 'toolbar' }, h('strong', {}, 'ربحية المعدات المملوكة'),
        h('span', { class: 'help' }, 'المصاريف = الأسطر اللي عليها المعدة من غير مشروع (من أي شركة). الإهلاك المحسوب = الفترة قبل بداية قيود الإهلاك بالمعدة.')),
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid report' },
        h('thead', {}, h('tr', {}, ['الكود', 'المعدة', 'الشركة', 'الساعات', 'إيراد فواتير', 'إيراد داخلي', 'المصاريف', 'السواق', 'إهلاك محسوب', 'الربح', 'تكلفة الساعة', 'للعلم: على المشاريع'].map((x) => h('th', {}, x)))),
        h('tbody', {}, rows.length ? rows.map((r) => h('tr', { onclick: () => detail(r, from.value, to.value) },
          h('td', { class: 'ltr' }, r.code), h('td', {}, r.name, r.kind === 'vehicle' ? h('small', { class: 'muted' }, ' (سيارة)') : '', r.has_asset_data ? '' : h('span', { class: 'badge warn', style: { marginInlineStart: '6px' }, title: 'تاريخ الشراء أو السعر أو العمر ناقص — من «الإهلاك وبيانات الأصول»' }, 'بيانات ناقصة')),
          h('td', {}, state.companyName(r.company_id)), h('td', { class: 'num' }, ZERO(r.hours)),
          h('td', { class: 'num' }, ZERO(r.ext_revenue)), h('td', { class: 'num' }, ZERO(r.int_revenue)), h('td', { class: 'num' }, ZERO(r.expenses)),
          h('td', { class: 'num' }, ZERO(r.driver_cost)), h('td', { class: 'num' }, ZERO(r.depreciation_calc)), h('td', { class: neg(r.profit) }, N(r.profit)),
          h('td', { class: 'num' }, perHour(r)), h('td', { class: 'num muted' }, ZERO(r.project_expenses))))
          : h('tr', {}, h('td', { colspan: 12, class: 'empty' }, 'لا توجد معدات مملوكة في الشركات المختارة'))),
        h('tfoot', {}, h('tr', {}, h('td', { colspan: 3 }, 'الإجمالي'), ...['hours', 'ext_revenue', 'int_revenue', 'expenses', 'driver_cost', 'depreciation_calc'].map((k) => h('td', { class: 'num' }, N(t[k] || 0))),
          h('td', { class: neg(t.profit) }, N(t.profit || 0)), h('td', {}), h('td', { class: 'num' }, N(t.project_expenses || 0))))))));
    return { name: `ربحية المعدات ${from.value} — ${to.value}`, aoa: [['الكود', 'المعدة', 'الشركة', 'الساعات', 'إيراد فواتير', 'إيراد داخلي', 'المصاريف', 'السواق', 'إهلاك محسوب', 'الربح', 'للعلم: على المشاريع'],
      ...rows.map((r) => [r.code, r.name, state.companyName(r.company_id), Number(r.hours), Number(r.ext_revenue), Number(r.int_revenue), Number(r.expenses), Number(r.driver_cost),
        Number(r.depreciation_calc), Number(r.profit), Number(r.project_expenses)])] };
  });
  const off = state.onCompaniesChange(() => { if (document.body.contains(el)) go(); else off(); });
  go();
}

// تفاصيل معدة: التايم شيت + الإيرادات + المصاريف المحسوبة + مصاريف على المشاريع للعلم
async function detail(r, from, to) {
  const m = modal({ title: `${r.code} — ${r.name}`, size: 'wide' });
  m.foot.append(h('button', { class: 'btn', onclick: () => m.close() }, 'إغلاق'));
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
      h('div', { class: 'section-title' }, 'التايم شيت (إيراد داخلي)'),
      tbl(['الشهر', 'المشروع', 'الشركة المتحمّلة', 'أيام', 'ساعات', 'السعر', 'السواق على المعدة', 'التحميل'], mine,
        (x) => [x.month.slice(0, 7), `${x.project_code} — ${x.project_name}`, state.companyName(x.company_id), ZERO(x.days), ZERO(x.hours), `${N(x.rate)} / ${unitName(x.unit)}`,
          ZERO(x.driver_cost), x.billed ? 'بفاتورة' : N(x.amount)]),
      h('div', { class: 'section-title' }, 'إيراد الفواتير'),
      tbl(['التاريخ', 'القيد', 'الحساب', 'الطرف', 'البيان', 'المشروع', 'المبلغ'], rev, lineCells),
      h('div', { class: 'section-title' }, 'المصاريف المحسوبة على المعدة (من غير مشروع)'),
      tbl(['التاريخ', 'القيد', 'الحساب', 'الطرف', 'البيان', 'المشروع', 'المبلغ'], ex, lineCells),
      h('div', { class: 'section-title' }, 'للعلم: مصاريف عليها المعدة والمشروع (محسوبة على المشروع)'),
      tbl(['التاريخ', 'القيد', 'الحساب', 'الطرف', 'البيان', 'المشروع', 'المبلغ'], pex, lineCells),
      Number(r.depreciation_calc) ? h('p', { class: 'help' }, `إهلاك محسوب من بطاقة الأصل للفترة: ${N(r.depreciation_calc)} (قبل بداية قيود الإهلاك بالمعدة — المقيد في الدفاتر إجمالي)`) : '');
  } catch (e) { m.body.replaceChildren(h('div', { class: 'notice bad' }, e.message)); }
}

// =====================================================================
// الإهلاك وبيانات الأصول
// =====================================================================
function renderDepreciation(el) {
  let co = state.selectedCompanies.length === 1 ? state.selectedCompanies[0] : (state.selectedCompanies[0] || state.companies()[0]?.id);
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
        'قسط ثابت شهري = (السعر − الخردة) ÷ شهور العمر، وأول شهر بنسبة أيامه من يوم الشراء. ',
        'مجمع الإهلاك الافتتاحي: لو سبته فاضي بيتحسب من البيانات؛ ولو كتبت رقم المراجع بيتستخدم هو والباقي يتوزع على باقي العمر. ',
        'القيد المقترح بيروح «المحاسبة ← القيود المقترحة» ومابيترحّلش غير لما تعتمده.')),
    settingsBox, checkBox, out);

  let rows = []; let accounts = [];

  async function load() {
    out.replaceChildren(h('div', { class: 'empty' }, 'جارٍ التحميل…'));
    try {
      const m = monthIn.value || ym(today());
      const [sch, chk, accs, st] = await Promise.all([
        rpc('depreciation_schedule', { p_company: co, p_month: monthStart(m) }, 'accounting'),
        rpc('depreciation_check', { p_company: co }, 'accounting'),
        acc.from('accounts').select('id, code, name, account_type, is_postable').eq('company_id', co).eq('status', 'active').eq('is_postable', true).in('account_type', ['asset', 'expense']).order('code'),
        core.from('settings').select('id, key, company_id, value').in('key', ['equipment.depr_accounts', 'equipment.depr_start']).eq('status', 'active')]);
      if (accs.error) throw new Error(accs.error.message);
      accounts = accs.data || [];
      rows = sch.map((r) => ({ ...r, _v: { purchase_date: r.purchase_date || '', purchase_cost: r.purchase_cost ?? '', salvage_value: r.salvage_value ?? '', life_years: r.life_years ?? '', depr_opening: r.depr_opening ?? '' }, _dirty: false }));
      drawSettings((st.data || []).find((x) => x.key === 'equipment.depr_accounts' && x.company_id === co), (st.data || []).find((x) => x.key === 'equipment.depr_start' && !x.company_id), chk);
      drawCheck(chk);
      draw(m);
    } catch (e) { out.replaceChildren(h('div', { class: 'notice bad' }, e.message)); }
  }

  function drawSettings(cfgRow, startRow, chk) {
    const cfg = cfgRow?.value || {};
    const sel = (type, v) => h('select', { class: 'input', disabled: !admin, style: { width: '100%', maxWidth: '100%' } }, h('option', { value: '' }, '—'),
      accounts.filter((a) => a.account_type === type).map((a) => h('option', { value: a.id, selected: a.id === v }, `${a.code} — ${a.name}`)));
    const f = { equipment: { expense: sel('expense', cfg.equipment?.expense), accum: sel('asset', cfg.equipment?.accum) },
      vehicle: { expense: sel('expense', cfg.vehicle?.expense), accum: sel('asset', cfg.vehicle?.accum) } };
    const start = h('input', { class: 'input', type: 'date', value: chk.start, disabled: !admin, style: { width: 'auto' } });
    const save = async () => {
      const value = { equipment: { expense: f.equipment.expense.value || null, accum: f.equipment.accum.value || null }, vehicle: { expense: f.vehicle.expense.value || null, accum: f.vehicle.accum.value || null } };
      const r1 = cfgRow ? await core.from('settings').update({ value }).eq('id', cfgRow.id)
        : await core.from('settings').insert({ key: 'equipment.depr_accounts', company_id: co, value, description: 'حسابات الإهلاك (المصروف والمجمع) للمعدات والسيارات' });
      if (r1.error) { toast(r1.error.message, 'bad'); return; }
      if (start.value && start.value !== chk.start) {
        const v = start.value.slice(0, 8) + '01';
        const r2_ = startRow ? await core.from('settings').update({ value: v }).eq('id', startRow.id)
          : await core.from('settings').insert({ key: 'equipment.depr_start', value: v, description: 'أول شهر لقيود الإهلاك المقترحة بالمعدة (ما قبله مقيد إجماليًا)' });
        if (r2_.error) { toast(r2_.error.message, 'bad'); return; }
      }
      toast('اتحفظت الإعدادات', 'ok'); load();
    };
    settingsBox.replaceChildren(
      h('div', { class: 'section-title', style: { marginTop: 0 } }, `إعدادات الإهلاك — ${state.companyName(co)}`),
      h('div', { class: 'grid2', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 20em), 1fr))', gap: '8px 16px' } },
        h('label', {}, 'المعدات — مصروف الإهلاك ', f.equipment.expense), h('label', {}, 'المعدات — مجمع الإهلاك ', f.equipment.accum),
        h('label', {}, 'السيارات — مصروف الإهلاك ', f.vehicle.expense), h('label', {}, 'السيارات — مجمع الإهلاك ', f.vehicle.accum),
        h('label', {}, 'أول شهر للقيود المقترحة ', start, h('span', { class: 'help' }, ' (كل الشركات — ما قبله مقيد إجماليًا)'))),
      admin ? h('div', { class: 'toolbar', style: { marginTop: '8px' } }, h('button', { class: 'btn', onclick: save }, 'حفظ الإعدادات')) : h('p', { class: 'help' }, 'تعديل الإعدادات للمدير فقط'));
  }

  function drawCheck(c) {
    const diff = (a, b) => r2(Number(a) - Number(b));
    const badge = (d) => h('span', { class: 'badge ' + (Math.abs(d) < 1 ? 'ok' : 'warn') }, Math.abs(d) < 1 ? 'متطابق' : 'فرق ' + N(d));
    checkBox.replaceChildren(h('div', { class: 'card', style: { marginBottom: '12px' } },
      h('div', { class: 'section-title', style: { marginTop: 0 } }, 'مطابقة جدول الأصول مع الدفاتر'),
      !c.configured ? h('p', { class: 'notice warn' }, 'حدد حسابات الإهلاك أعلاه عشان المطابقة تشتغل.') : '',
      h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'grid report' }, h('tbody', {},
        h('tr', { style: { cursor: 'default' } }, h('td', { style: { whiteSpace: 'normal' } }, `مجمع الإهلاك في ${c.opening_date}: الكروت`), h('td', { class: 'num' }, N(c.register_opening)),
          h('td', {}, 'الدفاتر'), h('td', { class: 'num' }, N(c.book_accum)), h('td', {}, badge(diff(c.register_opening, c.book_accum)))),
        h('tr', { style: { cursor: 'default' } }, h('td', { style: { whiteSpace: 'normal' } }, `إهلاك ${c.year_from.slice(0, 4)} لحد ${c.opening_date}: محسوب من الكروت`), h('td', { class: 'num' }, N(c.register_year)),
          h('td', {}, 'المقيد إجماليًا'), h('td', { class: 'num' }, N(c.book_year)), h('td', {}, badge(diff(c.register_year, c.book_year))))))),
      c.missing ? h('p', { class: 'help' }, `${c.missing} معدة بياناتها ناقصة (تاريخ الشراء أو السعر أو العمر) — مش داخلة في المطابقة ولا في القيد.`) : ''));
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
        h('thead', {}, h('tr', {}, ['الكود', 'المعدة', 'تاريخ الشراء', 'السعر', 'الخردة', 'العمر (سنين)', 'مجمع افتتاحي', 'نهاية العمر', 'إهلاك الشهر', 'المجمع آخر الشهر', 'صافي القيمة', 'السعر الداخلي'].map((x) => h('th', {}, x)))),
        h('tbody', {}, body.length ? body : h('tr', {}, h('td', { colspan: 12, class: 'empty' }, 'لا توجد معدات مملوكة لهذه الشركة — أضفها من «البيانات الأساسية ← المعدات والسيارات»'))),
        h('tfoot', {}, h('tr', {}, h('td', { colspan: 3 }, `${rows.length} معدة`), h('td', { class: 'num' }, N(t.c)), h('td', { colspan: 4 }),
          h('td', { class: 'num' }, N(t.m)), h('td', { class: 'num' }, N(t.a)), h('td', { class: 'num' }, N(t.n)), h('td', {}))))));
  }

  async function saveAssets() {
    const dirty = rows.filter((r) => r._dirty);
    if (!dirty.length) { toast('مفيش تعديلات', ''); return; }
    const errs = [];
    for (const r of dirty) {
      const v = r._v; const n = (x) => (String(x ?? '').trim() === '' ? null : num(x));
      try { await rpc('save_equipment_asset', { p_id: r.equipment_id, p: { purchase_date: v.purchase_date || null, purchase_cost: n(v.purchase_cost), salvage_value: n(v.salvage_value), life_years: n(v.life_years), depr_opening: n(v.depr_opening) } }); }
      catch (e) { errs.push(e.message); }
    }
    if (errs.length) toast(errs.slice(0, 3).join(' • '), 'bad'); else toast(`اتحفظت بيانات ${dirty.length} معدة`, 'ok');
    load();
  }

  async function propose() {
    const m = monthIn.value || ym(today());
    if (rows.some((r) => r._dirty)) { toast('احفظ بيانات الأصول الأول', 'warn'); return; }
    if (!await confirmDialog(`إنشاء قيد إهلاك شهر ${m} المقترح لـ${state.companyName(co)}؟ هيروح «القيود المقترحة» ومش هيترحّل غير لما تعتمده.`, { ok: 'إنشاء' })) return;
    try {
      const r = await rpc('propose_depreciation', { p_company: co, p_month: monthStart(m) }, 'accounting');
      toast(`اتعمل قيد مقترح بـ ${N(r.total)} على ${r.count} معدة${r.missing ? ` — ${r.missing} معدة بياناتها ناقصة مش داخلة` : ''} — اعتمده من المحاسبة ← القيود المقترحة`, 'ok');
    } catch (e) { toast(e.message, 'bad'); }
  }

  load();
}

export default {
  code: 'equipment',
  title: 'المعدات',
  tabs: [
    { path: 'timesheet', title: 'التايم شيت الشهري', group: 'التشغيل', wide: true, subtitle: 'أيام وساعات كل معدة مملوكة على كل مشروع، وتكلفتها بالسعر الداخلي على المشروع', render: renderTimesheet },
    { path: 'profit', title: 'ربحية المعدات', group: 'التقارير', subtitle: 'إيراد كل معدة (فواتير + داخلي) ومصاريفها والسواق والإهلاك وربحها', render: renderProfit, visible: () => state.can('accounting', 1) },
    { path: 'depreciation', title: 'الإهلاك وبيانات الأصول', group: 'الأصول', wide: true, subtitle: 'تاريخ الشراء والسعر والخردة والعمر لكل معدة، ومطابقتها مع الدفاتر، وقيد الإهلاك الشهري المقترح', render: renderDepreciation },
  ],
};
