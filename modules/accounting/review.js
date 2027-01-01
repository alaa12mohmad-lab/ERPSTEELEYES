// مراجعة المدير العام: كل قيد من تاريخ بداية المراجعة يظهر «بانتظار المراجعة»، ويراجعه المدير العام،
//   أو يعيده إلى المحاسب بملاحظة، أو يعدّل توزيعه (المشروع ومركز التكلفة والمعدة، وتقسيم السطر على مشاريع).
//   وفي الشاشة نفسها: تصفيات الصندوق المجمع والجرد بانتظار اعتماده. وللمحاسب: ما أعاده المدير وما عدّله.
//   القواعد كلها في قاعدة البيانات (048): ما يجوز تعديله، ورقم النسخة، ومنع قفل الفترة قبل المراجعة.
import { rpc } from '../../shared/sb.js';
import { h, fmt, modal, toast, askReason } from '../../shared/ui.js';
import { state } from '../../shared/state.js';
import { combo } from '../../shared/combo.js';
import { loadLookups } from './lookups.js';
import { openEntry } from './register.js';
import { openSettlement, openCount, COUNTS, bd } from '../custody/pool.js';

const R = (fn, args) => rpc(fn, args, 'accounting');
const num = (v) => fmt.num(v);
const put = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
const run = async (fn, ok) => { try { const r = await fn(); if (ok) toast(ok, 'ok'); return r ?? true; } catch (e) { toast(e.message, 'bad'); return null; } };
const ids = () => (state.selectedCompanies.length ? state.selectedCompanies : state.companies().map((c) => c.id));
const isReviewer = () => !!state.profile?.reviewer;
const STATE = { pending: ['بانتظار المراجعة', 'warn'], returned: ['أُعيد إلى المحاسب', 'bad'], reviewed: ['تمت المراجعة', 'ok'], cancelled: ['ملغى', ''] };
const badge = (s) => h('span', { class: 'badge ' + (STATE[s]?.[1] || '') }, STATE[s]?.[0] || s);
const moneyIn = (v) => h('input', { class: 'input num', type: 'number', step: '0.01', min: '0', value: v ?? '', style: { width: '130px' } });
const today = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);

export function renderReview(el) {
  const tabs = [
    { k: 'entries', t: 'القيود' },
    { k: 'settlements', t: 'تصفيات الصندوق المجمع', show: isReviewer },
    { k: 'counts', t: 'الجرد', show: isReviewer },
    { k: 'inbox', t: 'ملاحظات المدير العام', show: () => state.can('accounting', 2) },
  ].filter((x) => !x.show || x.show());
  let cur = tabs[0].k;
  const bar = h('div', { class: 'toolbar' }); const out = h('div');
  const labels = {};
  const drawBar = () => put(bar, tabs.map((x) => h('button', { class: 'btn' + (x.k === cur ? ' primary' : ''), onclick: () => { cur = x.k; drawBar(); draw(); } }, x.t, labels[x.k] ? h('span', { class: 'rv-count' }, String(labels[x.k])) : null)));
  const counts = async () => {
    try {
      const [c, g, inbox] = await Promise.all([R('review_counts', { p_companies: ids() }), isReviewer() ? R('gm_pending', { p_companies: ids() }) : null,
        state.can('accounting', 2) ? R('review_inbox', { p_companies: ids() }) : []]);
      labels.entries = c.pending || 0; labels.settlements = g?.settlements || 0; labels.counts = g?.counts || 0; labels.inbox = (inbox || []).length;
    } catch { /* ignore */ }
    drawBar();
  };
  const draw = () => ({ entries: drawEntries, settlements: drawSettlements, counts: drawCounts, inbox: drawInbox })[cur](out, () => { counts(); draw(); });
  el.replaceChildren(h('div', { class: 'card', style: { marginBottom: '12px' } }, bar), out);
  drawBar(); counts(); draw();
  const off = state.onCompaniesChange(() => { if (document.body.contains(el)) { counts(); draw(); } else off(); });
}

// ---------------------------------------------------------------------
// القيود
// ---------------------------------------------------------------------
function drawEntries(out, refresh) {
  const st = h('select', { class: 'input', style: { width: 'auto' } }, Object.entries({ pending: 'بانتظار المراجعة', returned: 'أُعيدت إلى المحاسب', reviewed: 'تمت المراجعة', cancelled: 'الملغاة', all: 'الكل' })
    .map(([v, t]) => h('option', { value: v }, t)));
  const from = h('input', { class: 'input', type: 'date', style: { width: 'auto' } }); const to = h('input', { class: 'input', type: 'date', style: { width: 'auto' } });
  const q = h('input', { class: 'input', placeholder: 'بحث: البيان أو رقم القيد أو الفاتورة', style: { width: '240px' } });
  const list = h('div'); const bulk = h('div', { class: 'toolbar' });
  let rows = []; const picked = new Set();
  const load = async () => {
    put(list, h('div', { class: 'empty' }, 'جارٍ التحميل…'));
    try { rows = await R('review_queue', { p_companies: ids(), p_state: st.value, p_from: from.value || null, p_to: to.value || null, p_q: q.value || null, p_limit: 500 }); }
    catch (e) { return put(list, h('div', { class: 'notice bad' }, e.message)); }
    picked.clear(); drawList();
  };
  const drawBulk = () => put(bulk, isReviewer() && st.value === 'pending' ? [
    h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => { rows.forEach((r) => (e.target.checked ? picked.add(r.entry_id) : picked.delete(r.entry_id))); drawList(); } }), ' تحديد الكل'),
    h('button', { class: 'btn primary', disabled: !picked.size, onclick: async () => {
      const items = rows.filter((r) => picked.has(r.entry_id)).map((r) => ({ id: r.entry_id, version: r.version }));
      if (await run(() => R('review_mark', { p_items: items }), `تمت مراجعة ${items.length} قيد`)) refresh();
    } }, `تمت المراجعة للمحدد (${picked.size})`)] : null);
  function drawList() {
    drawBulk();
    if (!rows.length) return put(list, h('div', { class: 'card' }, h('div', { class: 'empty' }, st.value === 'pending' ? 'لا توجد قيود بانتظار المراجعة' : 'لا توجد قيود')));
    const tbody = h('tbody');
    for (const r of rows) {
      const cb = isReviewer() && r.state === 'pending' ? h('input', { type: 'checkbox', checked: picked.has(r.entry_id), onclick: (e) => e.stopPropagation(), onchange: (e) => { if (e.target.checked) picked.add(r.entry_id); else picked.delete(r.entry_id); drawBulk(); } }) : null;
      const detail = h('tr', { class: 'rv-detail', style: { display: 'none' } }, h('td', { colspan: 8 }));
      const tr = h('tr', { class: 'clickable', onclick: () => {
        const open = detail.style.display === 'none';
        detail.style.display = open ? '' : 'none';
        if (open) entryPanel(detail.firstChild, r.entry_id, () => { refresh(); });
      } },
      h('td', {}, cb), h('td', {}, r.company_name), h('td', {}, bd(`${r.fiscal_year}-${r.entry_no}`)), h('td', {}, fmt.date(r.entry_date)),
      h('td', { class: 'wrap' }, bd(r.description), r.returned_note ? h('div', { class: 'help neg' }, 'ملاحظة المدير: ' + bd(r.returned_note)) : null),
      h('td', { class: 'help' }, bd(r.origin?.label || (r.source === 'manual' ? 'يدوي' : r.source === 'import' ? 'مستورد' : ''))),
      h('td', { class: 'num' }, num(r.total)),
      h('td', {}, badge(r.state), r.edited_after ? h('span', { class: 'badge warn' }, 'عُدِّل بعد المراجعة') : null,
        r.state === 'reviewed' && r.reviewed_by_name ? h('div', { class: 'help' }, `${r.reviewed_by_name} — ${fmt.datetime(r.reviewed_at)}`) : null));
      tbody.append(tr, detail);
    }
    put(list, h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 'grid report rv-table' },
      h('thead', {}, h('tr', {}, ['', 'الشركة', 'القيد', 'التاريخ', 'البيان', 'المصدر', 'المبلغ', 'الحالة'].map((x) => h('th', {}, x)))), tbody))),
      h('p', { class: 'help' }, `${rows.length} قيد. اضغط على القيد لعرض أسطره ومراجعته. المراجعة من ${'تاريخ بداية المراجعة'} فقط، وقيود قبله لا تظهر.`));
  }
  [st, from, to].forEach((x) => { x.onchange = load; });
  q.onkeydown = (e) => { if (e.key === 'Enter') load(); };
  put(out, h('div', { class: 'card', style: { marginBottom: '12px' } }, h('div', { class: 'toolbar' }, st, h('span', { class: 'help' }, 'من'), from, h('span', { class: 'help' }, 'إلى'), to, q,
    h('button', { class: 'btn', onclick: load }, 'عرض'), h('div', { class: 'grow' }), bulk)), list);
  load();
}

// تفاصيل قيد: الأسطر، وتعديل التوزيع (للمدير العام)، والإجراءات، والسجل
async function entryPanel(cell, id, refresh) {
  put(cell, h('div', { class: 'empty' }, 'جارٍ التحميل…'));
  let d;
  try { d = await R('review_entry', { p_entry: id }); } catch (e) { return put(cell, h('div', { class: 'notice bad' }, e.message)); }
  const canEdit = d.reviewer && d.in_scope && d.status === 'active' && !d.locked && !['sales', 'bill', 'custody', 'pool'].includes(d.origin?.kind);
  const lk = canEdit ? await loadLookups(d.company_id).catch(() => null) : null;
  const edits = new Map();   // line_id -> [{amount, project_id, cost_center_id, equipment_id}]
  const changed = () => [...edits.entries()].some(([lid, parts]) => {
    const l = d.lines.find((x) => x.id === lid);
    return parts.length > 1 || parts[0].project_id !== l.project_id || parts[0].cost_center_id !== l.cost_center_id || parts[0].equipment_id !== l.equipment_id;
  });
  const actions = h('div', { class: 'toolbar', style: { marginTop: '8px' } });
  const partsEditor = (l, box) => {
    const amt = Number(l.debit) || Number(l.credit);
    const parts = edits.get(l.id) || [{ amount: amt, project_id: l.project_id, cost_center_id: l.cost_center_id, equipment_id: l.equipment_id }];
    edits.set(l.id, parts);
    const left = h('span', { class: 'help' });
    const recalc = () => { const s = parts.reduce((t, p) => t + (Number(p.amount) || 0), 0); left.textContent = `المجموع ${num(s)} من ${num(amt)}${Math.abs(s - amt) > 0.004 ? ' — الباقي ' + num(amt - s) : ' ✓'}`; drawActions(); };
    const drawParts = () => {
      put(box, parts.map((p, i) => {
        const a = moneyIn(p.amount); a.oninput = () => { p.amount = Number(a.value) || 0; recalc(); };
        const pj = combo({ options: lk.projects, listKey: 'rv-proj', value: p.project_id, placeholder: 'المشروع', onChange: () => { p.project_id = pj.id; drawActions(); } });
        const cc = l.cost_center_rule !== 'forbidden' ? combo({ options: lk.costCenters, listKey: 'rv-cc', value: p.cost_center_id, placeholder: 'مركز التكلفة', onChange: () => { p.cost_center_id = cc.id; drawActions(); } }) : null;
        const eq = l.equipment_rule !== 'forbidden' ? combo({ options: lk.equipment, listKey: 'rv-eq', value: p.equipment_id, placeholder: 'المعدة', onChange: () => { p.equipment_id = eq.id; drawActions(); } }) : null;
        return h('div', { class: 'toolbar rv-part' }, parts.length > 1 ? a : h('span', { class: 'num' }, num(p.amount)), pj.el, cc?.el, eq?.el,
          parts.length > 1 ? h('button', { class: 'btn sm ghost', onclick: () => { parts.splice(i, 1); if (parts.length === 1) parts[0].amount = amt; drawParts(); recalc(); } }, '×') : null);
      }), h('div', { class: 'toolbar' }, h('button', { class: 'btn sm ghost', onclick: () => {
        const s = parts.reduce((t, p) => t + (Number(p.amount) || 0), 0);
        parts.push({ amount: Math.max(0, Math.round((amt - s) * 100) / 100), project_id: null, cost_center_id: null, equipment_id: null }); drawParts(); recalc();
      } }, '＋ تقسيم على مشروع آخر'), parts.length > 1 ? left : null));
    };
    drawParts();
  };
  const lineRows = d.lines.map((l) => {
    const dims = h('div');
    if (canEdit && l.editable && lk) partsEditor(l, dims);
    else put(dims, [l.project, l.cost_center, l.equipment].filter(Boolean).join(' · '));
    return h('tr', {}, h('td', {}, `${l.account_code} — ${l.account_name}`), h('td', {}, l.party || ''), h('td', {}, dims),
      h('td', { class: 'help wrap' }, bd([l.invoice_no ? 'ف ' + l.invoice_no : '', l.description].filter(Boolean).join(' — '))),
      h('td', { class: 'num' }, Number(l.debit) ? num(l.debit) : ''), h('td', { class: 'num' }, Number(l.credit) ? num(l.credit) : ''));
  });
  const drawActions = () => {
    const ch = changed();
    put(actions,
      d.reviewer && d.in_scope && d.status === 'active' && d.state !== 'reviewed' && !ch ? h('button', { class: 'btn primary', onclick: async () => {
        if (await run(() => R('review_mark', { p_items: [{ id: d.id, version: d.version }] }), 'تمت المراجعة')) refresh();
      } }, 'تمت المراجعة') : null,
      ch ? h('button', { class: 'btn primary', onclick: () => saveDist(true) }, 'حفظ التوزيع وتمت المراجعة') : null,
      ch ? h('button', { class: 'btn', onclick: () => saveDist(false) }, 'حفظ التوزيع فقط') : null,
      d.reviewer && d.in_scope && d.status === 'active' && d.state !== 'returned' ? h('button', { class: 'btn', onclick: async () => {
        const note = await askReason('ملاحظتك للمحاسب', { ok: 'إعادة إلى المحاسب' }); if (!note) return;
        if (await run(() => R('review_return', { p_entry: d.id, p_version: d.version, p_note: note }), 'أُعيد إلى المحاسب')) refresh();
      } }, 'إعادة إلى المحاسب بملاحظة') : null,
      h('button', { class: 'btn ghost', onclick: () => openEntry(d.id, { onChange: refresh }) }, 'فتح القيد'),
      d.locked ? h('span', { class: 'help' }, 'الفترة مقفلة — لا تعديل') : null,
      canEdit ? null : d.reviewer && ['sales', 'bill', 'custody', 'pool'].includes(d.origin?.kind) ? h('span', { class: 'help' }, `قيد ${d.origin.label}: توزيعه من مستنده`) : null);
  };
  const saveDist = async (review) => {
    const bad = [...edits.entries()].find(([lid, parts]) => { const l = d.lines.find((x) => x.id === lid); return Math.abs(parts.reduce((t, p) => t + (Number(p.amount) || 0), 0) - (Number(l.debit) || Number(l.credit))) > 0.004; });
    if (bad) return toast('مجموع أجزاء السطر لا يساوي مبلغه', 'bad');
    const note = await askReason('سبب تعديل التوزيع', { ok: 'حفظ', note: 'مثال: الفاتورة على مشروعين' }); if (!note) return;
    const changes = [...edits.entries()].map(([line_id, parts]) => ({ line_id, parts }));
    if (await run(() => R('review_redistribute', { p_entry: d.id, p_version: d.version, p_changes: changes, p_note: note, p_review: review }), review ? 'حُفظ التوزيع وتمت المراجعة' : 'حُفظ التوزيع')) refresh();
  };
  put(cell, h('div', { class: 'rv-panel' },
    d.edited_after ? h('div', { class: 'notice warn' }, 'عُدِّل القيد بعد مراجعتك — الفرق في «السجل» أدناه') : null,
    d.state === 'returned' ? h('div', { class: 'notice bad' }, 'أُعيد إلى المحاسب: ' + (d.log.find((g) => g.action === 'return')?.note || '')) : null,
    h('div', { class: 'table-wrap' }, h('table', { class: 'grid report' }, h('thead', {}, h('tr', {}, ['الحساب', 'الطرف', 'المشروع / مركز التكلفة / المعدة', 'البيان', 'مدين', 'دائن'].map((x) => h('th', {}, x)))),
      h('tbody', {}, lineRows))),
    canEdit && d.lines.some((l) => l.editable) ? h('p', { class: 'help' }, 'يُعدَّل المشروع ومركز التكلفة والمعدة على أسطر الإيراد والمصروف فقط، ويُقسم السطر بالحساب نفسه والمجموع نفسه. الضريبة والبنك والأطراف لا تتغير.') : null,
    actions,
    d.log.length || d.versions.length ? h('details', {}, h('summary', {}, 'السجل'),
      h('ul', { class: 'help' }, d.log.map((g) => h('li', {}, bd(`${fmt.datetime(g.at)} — ${g.by || ''}: ${({ review: 'تمت المراجعة', return: 'أُعيد إلى المحاسب', redistribute: 'عدّل التوزيع', auto: 'روجع تلقائيًا' })[g.action]} (النسخة ${g.version})${g.note ? ' — ' + g.note : ''}`))),
        d.versions.map((v) => h('li', {}, bd(`${fmt.datetime(v.at)} — ${v.by || ''}: ${v.action === 'cancel' ? 'إلغاء' : 'تعديل'} ← النسخة ${v.version} — ${v.reason}`))))) : null));
  drawActions();
}

// ---------------------------------------------------------------------
// تصفيات المجمع والجرد بانتظار المدير العام
// ---------------------------------------------------------------------
async function drawSettlements(out, refresh) {
  put(out, h('div', { class: 'empty' }, 'جارٍ التحميل…'));
  const g = await R('gm_pending_list', {}).catch((e) => ({ error: e.message }));
  if (g.error) return put(out, h('div', { class: 'notice bad' }, g.error));
  put(out, h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 'grid report' },
    h('thead', {}, h('tr', {}, ['الصندوق', 'التصفية', 'التاريخ', 'البنود', 'الإجمالي', 'أُرسلت'].map((x) => h('th', {}, x)))),
    h('tbody', {}, g.settlements.length ? g.settlements.map((s) => h('tr', { class: 'clickable', onclick: () => openSettlement(s.id, refresh) },
      h('td', {}, s.pool), h('td', {}, 'تصفية ' + s.no), h('td', {}, fmt.date(s.date)), h('td', { class: 'num' }, String(s.items)), h('td', { class: 'num' }, num(s.total)), h('td', { class: 'help' }, fmt.datetime(s.submitted_at))))
      : h('tr', {}, h('td', { colspan: 6, class: 'empty' }, 'لا توجد تصفيات بانتظار اعتمادك')))))),
    h('p', { class: 'help' }, 'افتح التصفية: راجع الشركة التي تتحمل كل مصروف ومشروعه، وعدّل المشروع أو قسّم المصروف، أو ارفض مصروف عهدة (يعود على صاحبها)، ثم اعتمد فتُرحَّل القيود.'));
}

async function drawCounts(out, refresh) {
  put(out, h('div', { class: 'empty' }, 'جارٍ التحميل…'));
  const g = await R('gm_pending_list', {}).catch((e) => ({ error: e.message }));
  if (g.error) return put(out, h('div', { class: 'notice bad' }, g.error));
  put(out, h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 'grid report' },
    h('thead', {}, h('tr', {}, ['الصندوق', 'الجرد', 'التاريخ', 'المعدود', 'الدفتري', 'الفرق'].map((x) => h('th', {}, x)))),
    h('tbody', {}, g.counts.length ? g.counts.map((k) => h('tr', { class: 'clickable', onclick: () => openCount(k.id, refresh) },
      h('td', {}, k.place), h('td', {}, 'رقم ' + k.no), h('td', {}, fmt.date(k.date)), h('td', { class: 'num' }, num(k.counted)), h('td', { class: 'num' }, num(k.book)),
      h('td', { class: 'num' + (Number(k.difference) < 0 ? ' neg' : '') }, num(k.difference))))
      : h('tr', {}, h('td', { colspan: 6, class: 'empty' }, 'لا توجد جرودات بانتظار اعتمادك')))))));
  void COUNTS;
}

// ---------------------------------------------------------------------
// للمحاسب: ما أعاده المدير العام، وما عدّل توزيعه
// ---------------------------------------------------------------------
async function drawInbox(out, refresh) {
  put(out, h('div', { class: 'empty' }, 'جارٍ التحميل…'));
  const rows = await R('review_inbox', { p_companies: ids() }).catch((e) => ({ error: e.message }));
  if (rows.error) return put(out, h('div', { class: 'notice bad' }, rows.error));
  const unseen = rows.filter((r) => r.action === 'redistribute').map((r) => r.log_id);
  put(out, h('div', { class: 'card' },
    unseen.length ? h('div', { class: 'toolbar' }, h('button', { class: 'btn', onclick: async () => { if (await run(() => R('review_ack', { p_ids: unseen }), 'تم')) refresh(); } }, 'تم الاطلاع على كل التعديلات')) : null,
    h('div', { class: 'table-wrap' }, h('table', { class: 'grid report' },
      h('thead', {}, h('tr', {}, ['الشركة', 'القيد', 'التاريخ', 'البيان', 'ما حدث', 'الملاحظة', 'من', 'متى', ''].map((x) => h('th', {}, x)))),
      h('tbody', {}, rows.length ? rows.map((r) => h('tr', {},
        h('td', {}, r.company_name), h('td', {}, bd(r.ref)), h('td', {}, fmt.date(r.entry_date)), h('td', { class: 'wrap' }, bd(r.description)),
        h('td', {}, r.action === 'return' ? h('span', { class: 'badge bad' }, 'أعاده لك') : h('span', { class: 'badge warn' }, 'عدّل التوزيع')),
        h('td', { class: 'wrap' }, r.note || ''), h('td', {}, r.by_name || ''), h('td', { class: 'help' }, fmt.datetime(r.at)),
        h('td', {}, h('button', { class: 'btn sm', onclick: () => openEntry(r.entry_id, { onChange: refresh }) }, 'فتح القيد'),
          r.action === 'redistribute' ? h('button', { class: 'btn sm ghost', onclick: async () => { if (await run(() => R('review_ack', { p_ids: [r.log_id] }))) refresh(); } }, 'تم الاطلاع') : null)))
        : h('tr', {}, h('td', { colspan: 9, class: 'empty' }, 'لا توجد ملاحظات'))))),
    h('p', { class: 'help' }, 'القيد المعاد: صحّحه من «فتح القيد» ← تعديل، فيعود «بانتظار المراجعة» تلقائيًا.')));
}

// بطاقة لوحة التحكم
export async function reviewWidget(el) {
  try {
    const [c, g, inbox] = await Promise.all([R('review_counts', { p_companies: ids() }), isReviewer() ? R('gm_pending', { p_companies: ids() }) : null,
      state.can('accounting', 2) ? R('review_inbox', { p_companies: ids() }) : []]);
    put(el, h('div', { class: 'kpis' },
      isReviewer() ? h('a', { class: 'kpi main', href: '#/accounting/review' }, h('small', {}, 'قيود بانتظار مراجعتك'), h('b', {}, String(c.pending || 0))) : h('a', { class: 'kpi', href: '#/accounting/review' }, h('small', {}, 'قيود بانتظار المدير العام'), h('b', {}, String(c.pending || 0))),
      g?.settlements ? h('a', { class: 'kpi', href: '#/accounting/review' }, h('small', {}, 'تصفيات المجمع'), h('b', {}, String(g.settlements))) : null,
      g?.counts ? h('a', { class: 'kpi', href: '#/accounting/review' }, h('small', {}, 'جرد بانتظار الاعتماد'), h('b', {}, String(g.counts))) : null,
      (inbox || []).length ? h('a', { class: 'kpi', href: '#/accounting/review' }, h('small', {}, 'ملاحظات المدير العام'), h('b', {}, String(inbox.length))) : null,
      c.edited_after ? h('a', { class: 'kpi', href: '#/accounting/review' }, h('small', {}, 'عُدِّلت بعد المراجعة'), h('b', {}, String(c.edited_after))) : null));
  } catch (e) { put(el, h('div', { class: 'help' }, e.message)); }
  void today;
}
