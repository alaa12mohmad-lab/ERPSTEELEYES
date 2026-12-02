// صفحات القيود: إدخال شبه Excel (صفحة فيها قيود كثيرة)، والتنقل بين الصفحات المحفوظة
import { acc, core, rpc, selectAll } from '../../shared/sb.js';
import { h, toast, fmt, store, confirmDialog } from '../../shared/ui.js';
import { state } from '../../shared/state.js';
import { loadLookups, companySelect, ENTRY_TYPES, TAX_CATEGORIES } from './lookups.js';
import { openEntry, entryBadges } from './register.js';
import { createEditor, emptyEntry, emptyLine } from './editor.js';
import { printEntries } from './print.js';

// الصفحة المحفوظة: تختفي الأعمدة الفارغة في كل الأسطر
function emptyCols(lines) {
  const has = { party: (l) => l.party_name, inv: (l) => l.invoice_no, invdate: (l) => l.invoice_date, due: (l) => l.due_date, tax: (l) => l.tax_base || (l.tax_category && l.tax_category !== 'standard'),
    project: (l) => l.project_name, cc: (l) => l.cost_center_name, eq: (l) => l.equipment_name, item: (l) => l.item_name, note: (l) => l.line_description };
  return Object.entries(has).filter(([, f]) => !lines.some(f)).map(([k]) => 'hide-' + k).join(' ');
}

// قبل الحفظ: إذا وُجدت تنبيهات تكرار في أرقام الفواتير يُطلب تأكيد المستخدم (التنبيه نفسه لا يمنع الحفظ)
async function confirmInvoiceIssues(editor) {
  try { await editor.flushChecks?.(); } catch { /* الفحص اختياري */ }
  const n = editor.issues?.().length || 0;
  if (!n) return true;
  return confirmDialog(`توجد ${n} تنبيهات على أرقام الفواتير (قد تكون الفاتورة مسجّلة من قبل) — التفاصيل في الشريط أعلى الجدول. هل تريد الحفظ رغم ذلك؟`, { ok: 'نعم، احفظ' });
}

export function renderJournal(el, { focusEntry } = {}) {
  let company = null; let lk = null;
  let mode = 'new'; let batches = []; let idx = -1;
  const body = h('div');
  const pageInput = h('input', { class: 'input', style: { width: '90px', textAlign: 'center' }, placeholder: 'رقم الصفحة', title: 'اكتب رقم الصفحة واضغط Enter (مثال: 3 أو 2026/3)' });
  const entrySearch = h('input', { class: 'input', style: { width: '130px' }, placeholder: 'بحث برقم قيد', title: 'مثال: 15 أو 2026-15' });
  const pageLabel = h('span', { class: 'help', style: { minWidth: '120px' } });
  const prevBtn = h('button', { class: 'btn', title: 'الصفحة السابقة', onclick: () => go(idx === -1 ? batches.length - 1 : idx - 1) }, '→ السابقة');
  const nextBtn = h('button', { class: 'btn', title: 'الصفحة التالية', onclick: () => go(idx + 1) }, 'التالية ←');
  const newBtn = h('button', { class: 'btn primary', onclick: () => openNew() }, '+ صفحة جديدة');
  const sel = companySelect(async (v) => { company = v; await init(); });
  company = sel.value;

  el.replaceChildren(
    h('div', { class: 'card', style: { marginBottom: '12px' } }, h('div', { class: 'toolbar' },
      h('label', { style: { fontWeight: 600 } }, 'الشركة:'), sel,
      h('span', { style: { width: '12px' } }),
      prevBtn, pageInput, nextBtn, pageLabel, h('div', { class: 'grow' }), entrySearch, newBtn)),
    body);

  pageInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const t = pageInput.value.trim(); if (!t) return;
    const m = t.match(/^(\d{4})\s*[/\-]\s*(\d+)$/);
    const year = m ? Number(m[1]) : (batches[idx]?.fiscal_year || new Date().getFullYear());
    const no = Number(m ? m[2] : t);
    const i = batches.findIndex((b) => b.fiscal_year === year && b.batch_no === no);
    if (i === -1) toast(`لا توجد صفحة رقم ${no} في ${year}`, 'bad'); else go(i);
  });
  entrySearch.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    const t = entrySearch.value.trim(); if (!t) return;
    const m = t.match(/^(\d{4})\s*[/\-]\s*(\d+)$/);
    const year = m ? Number(m[1]) : new Date().getFullYear();
    const no = Number(m ? m[2] : t);
    const { data } = await acc.from('journal_entries').select('id, batch_id').eq('company_id', company).eq('fiscal_year', year).eq('entry_no', no).maybeSingle();
    if (!data) { toast(`لا يوجد قيد رقم ${year}-${no}`, 'bad'); return; }
    const i = batches.findIndex((b) => b.id === data.batch_id);
    if (i === -1) openEntry(data.id, { onChange: () => init(true) }); else go(i, data.id);
  });

  async function init(keepView = false) {
    body.replaceChildren(h('div', { class: 'empty' }, 'جارٍ التحميل…'));
    lk = await loadLookups(company, { force: true });
    const { data } = await acc.from('batches').select('id, fiscal_year, batch_no, created_at, created_by, notes').eq('company_id', company)
      .order('fiscal_year').order('batch_no');
    batches = data || [];
    if (focusEntry) { const f = focusEntry; focusEntry = null; const b = batches.findIndex((x) => x.id === f.batch_id); if (b !== -1) return go(b, f.id); }
    if (keepView && mode === 'view' && idx >= 0) return go(Math.min(idx, batches.length - 1));
    openNew();
  }

  function updateNav() {
    prevBtn.disabled = batches.length === 0 || idx === 0;
    nextBtn.disabled = idx === -1 || idx >= batches.length - 1;
    newBtn.style.display = mode === 'new' ? 'none' : '';
    pageInput.value = idx >= 0 ? batches[idx].batch_no : '';
    pageLabel.textContent = idx >= 0 ? `صفحة ${batches[idx].batch_no} من سنة ${batches[idx].fiscal_year} — ${idx + 1} / ${batches.length}`
      : `صفحة جديدة — ${batches.length} صفحة محفوظة`;
  }

  // ===================================================================
  // صفحة جديدة
  // ===================================================================
  // المسودة لكل مستخدم: إذا استخدم أكثر من شخص الجهاز نفسه لا يرى أحدهم مسودة الآخر
  const draftKey = () => `erp-je-draft-${company}-${state.profile?.id || ''}`;
  let saveTimer = null;
  const saveDraft = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => store.set(draftKey(), editor?.entries), 400); };
  let editor = null;

  function openNew() {
    mode = 'new'; idx = -1;
    let d = store.get(draftKey(), null);
    const old = 'erp-je-draft-' + company;   // مسودة من إصدار قديم (قبل 0.8.1)
    if (!d && store.get(old, null)) { d = store.get(old, null); store.set(draftKey(), d); localStorage.removeItem(old); }
    const list = Array.isArray(d) && d.length ? d.map((e) => ({ ...emptyEntry(), ...e, lines: (e.lines || []).map((l) => ({ ...emptyLine(), ...l })) })) : [emptyEntry()];
    if (!state.can('accounting', 2)) {
      body.replaceChildren(h('div', { class: 'notice' }, 'صلاحيتك عرض القيود فقط. استخدم أزرار التنقل لعرض الصفحات المحفوظة.'));
      if (batches.length) go(batches.length - 1);
      updateNav(); return;
    }
    const saveBtn = h('button', { class: 'btn primary', onclick: savePage }, 'حفظ الصفحة');
    editor = createEditor({ lk, company, entries: list, onChange: saveDraft,
      notice: Array.isArray(d) && d.length ? 'استُرجعت مسودة محفوظة في هذا المتصفح لم تُحفظ بعد.' : null,
      footExtras: () => [
        h('button', { class: 'btn danger', onclick: async () => { if (await confirmDialog('مسح كل ما في الصفحة؟', { ok: 'مسح', danger: true })) { store.set(draftKey(), null); editor.load([emptyEntry()]); } } }, 'مسح الصفحة'),
        saveBtn] });
    body.replaceChildren(editor.el);
    updateNav();
  }

  async function savePage() {
    document.activeElement?.blur();
    await new Promise((r) => setTimeout(r, 20));
    let c;
    try { c = editor.collect(); } catch (err) { editor.showError(err.message, err.at); toast(err.message, 'bad'); return; }
    const btn = body.querySelector('.btn.primary'); if (btn) btn.disabled = true;
    if (!(await confirmInvoiceIssues(editor))) { if (btn) btn.disabled = false; return; }
    try {
      const res = await rpc('post_batch', { p_company: company, p_entries: c.payload }, 'accounting');
      store.set(draftKey(), null);
      const nos = res.entries.map((x) => x.entry_no);
      toast(`حُفظت الصفحة ${res.batch_no} — القيود ${Math.min(...nos)} إلى ${Math.max(...nos)}`, 'ok');
      const { data } = await acc.from('batches').select('id, fiscal_year, batch_no, created_at, created_by, notes').eq('company_id', company).order('fiscal_year').order('batch_no');
      batches = data || [];
      go(batches.findIndex((b) => b.id === res.batch_id));
    } catch (err) {
      editor.showServerError(err.message, c.clean);
      toast(err.message, 'bad');
    } finally { if (btn) btn.disabled = false; }
  }

  // ===================================================================
  // عرض صفحة محفوظة
  // ===================================================================
  async function go(i, highlightEntry) {
    if (i < 0 || i >= batches.length) return;
    mode = 'view'; idx = i; updateNav();
    const b = batches[i];
    body.replaceChildren(h('div', { class: 'empty' }, 'جارٍ التحميل…'));
    const [{ data: lines }, { data: ents }, { data: users }] = await Promise.all([
      selectAll(() => acc.from('v_lines').select('*').eq('batch_id', b.id).order('entry_no').order('line_no').order('id')),
      selectAll(() => acc.from('v_entries').select('*').eq('batch_id', b.id).order('entry_no').order('id')),
      core.from('v_user_names').select('id, full_name'),
    ]);
    const ent = Object.fromEntries((ents || []).map((x) => [x.id, x]));
    const byEntry = {};
    (lines || []).forEach((l) => { (byEntry[l.entry_id] = byEntry[l.entry_id] || []).push(l); });
    const who = (users || []).find((u) => u.id === b.created_by)?.full_name || '';
    const tbody = h('tbody');
    let totD = 0, totC = 0, nCancelled = 0;
    (ents || []).forEach((info, k) => {
      const ls = byEntry[info.id] || [];
      const cancelled = info.status === 'cancelled';
      if (cancelled) nCancelled++;
      ls.forEach((l, j) => {
        if (!cancelled) { totD += Number(l.debit); totC += Number(l.credit); }
        const tr = h('tr', { class: 'je-row' + (k % 2 ? ' alt' : '') + (j === 0 ? ' first' : '') + (info.id === highlightEntry ? ' hl' : '') + (cancelled ? ' cancelled' : ''),
          onclick: () => openEntry(info.id, { onChange: () => go(idx) }) });
        if (j === 0) {
          tr.append(h('td', { rowspan: ls.length, class: 'je-no' },
            h('div', { class: 'je-num ltr' }, `${l.fiscal_year}-${l.entry_no}`), ...entryBadges(info)),
          h('td', { rowspan: ls.length }, fmt.date(info.entry_date)),
          h('td', { rowspan: ls.length, class: 'je-desc-cell' }, info.description));
        }
        tr.append(h('td', {}, `${l.account_code} — ${l.account_name}`), h('td', { class: 'num' }, Number(l.debit) ? fmt.num(l.debit) : ''),
          h('td', { class: 'num' }, Number(l.credit) ? fmt.num(l.credit) : ''), h('td', { class: 'c-party' }, l.party_name || ''),
          h('td', { class: 'ltr c-inv' }, l.invoice_no || ''), h('td', { class: 'c-invdate' }, fmt.date(l.invoice_date)), h('td', { class: 'c-due' }, fmt.date(l.due_date)),
          h('td', { class: 'c-tax' + (l.tax_base ? ' num' : '') }, l.tax_base ? fmt.num(l.tax_base) : l.tax_category && l.tax_category !== 'standard' ? TAX_CATEGORIES[l.tax_category] : ''),
          h('td', { class: 'c-project' }, l.project_name || ''), h('td', { class: 'c-cc' }, l.cost_center_name || ''), h('td', { class: 'c-eq' }, l.equipment_name || ''), h('td', { class: 'c-item' }, l.item_name || ''), h('td', { class: 'c-note' }, l.line_description || ''));
        tbody.append(tr);
      });
    });
    const printBtn = h('button', { class: 'btn', onclick: (ev) => { ev.stopPropagation(); printEntries((ents || []).map((e) => ({ entry: e, lines: byEntry[e.id] || [] })), users || []); } }, 'طباعة الصفحة');
    // إضافة قيود جديدة إلى الصفحة نفسها بعد حفظها (القيود المحفوظة لا تتغير)
    const appendBox = h('div');
    const canAppend = state.can('accounting', 2) && (ents || []).length < 200;
    const addBtn = canAppend ? h('button', { class: 'btn primary', onclick: () => openAppend(b, ents || [], appendBox, addBtn) }, '+ إضافة قيود لهذه الصفحة') : null;
    body.replaceChildren(
      h('div', { class: 'notice', style: { marginBottom: '10px', display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'center' } },
        h('strong', {}, `صفحة رقم ${b.batch_no} — ${b.fiscal_year}`), h('span', {}, `حُفظت ${fmt.datetime(b.created_at)}`), who && h('span', {}, 'بواسطة ' + who),
        h('span', {}, `${(ents || []).length} قيد` + (nCancelled ? ` (${nCancelled} ملغي)` : '')), h('span', { class: 'help' }, 'اضغط على أي قيد لفتحه: طباعة، تعديل، إلغاء، عكس، حذف.'),
        h('span', { class: 'grow' }), addBtn, printBtn),
      h('div', { class: 'card' }, h('div', { class: 'table-wrap je-wrap' }, h('table', { class: 'grid je-grid view ' + emptyCols(lines || []) },
        h('thead', {}, h('tr', {}, [['', 'القيد'], ['', 'التاريخ'], ['', 'البيان'], ['', 'الحساب'], ['', 'مدين'], ['', 'دائن'], ['party', 'الطرف'], ['inv', 'رقم الفاتورة'],
          ['invdate', 'تاريخ الفاتورة'], ['due', 'الاستحقاق'], ['tax', 'الضريبة'], ['project', 'المشروع'], ['cc', 'مركز التكلفة'], ['eq', 'المعدة'], ['item', 'البند'], ['note', 'بيان السطر']].map(([k, t]) => h('th', { class: k ? 'c-' + k : '' }, t)))),
        tbody,
        h('tfoot', {}, h('tr', {}, h('td', { colspan: 4, style: { fontWeight: 700 } }, 'الإجمالي' + (nCancelled ? ' (بدون الملغي)' : '')),
          h('td', { class: 'num', style: { fontWeight: 700 } }, fmt.num(totD)), h('td', { class: 'num', style: { fontWeight: 700 } }, fmt.num(totC)), h('td', { colspan: 9 })))))),
      appendBox);
    // إذا وُجدت مسودة إضافة غير محفوظة لهذه الصفحة تُفتح تلقائيًا حتى لا تضيع
    if (canAppend && Array.isArray(store.get(appendKey(b.id), null))) openAppend(b, ents || [], appendBox, addBtn);
    else if (highlightEntry) setTimeout(() => body.querySelector('tr.hl')?.scrollIntoView({ block: 'center' }), 50);
  }

  // ===================================================================
  // إضافة قيود لصفحة محفوظة
  // ===================================================================
  const appendKey = (batchId) => `erp-je-append-${batchId}-${state.profile?.id || ''}`;
  function openAppend(b, ents, box, btn) {
    if (btn) btn.style.display = 'none';
    const key = appendKey(b.id);
    const d = store.get(key, null);
    const last = ents.filter((e) => e.status !== 'cancelled').map((e) => e.entry_date).sort().pop();
    const t = new Date(); const todayStr = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    const defDate = t.getFullYear() === b.fiscal_year ? todayStr : (last || `${b.fiscal_year}-12-31`);
    const list = Array.isArray(d) && d.length ? d.map((e) => ({ ...emptyEntry(), ...e, lines: (e.lines || []).map((l) => ({ ...emptyLine(), ...l })) })) : [emptyEntry(defDate)];
    let timer = null;
    const dropDraft = () => { store.set(key, null); try { localStorage.removeItem(key); } catch { /* التخزين غير متاح */ } };
    const ed = createEditor({ lk, company, entries: list,
      onChange: () => { clearTimeout(timer); timer = setTimeout(() => store.set(key, ed?.entries), 400); },
      notice: Array.isArray(d) && d.length ? 'استُرجعت مسودة إضافة لهذه الصفحة لم تُحفظ بعد.' : null,
      footExtras: () => [
        h('button', { class: 'btn', onclick: async () => {
          if (!(await confirmDialog('إلغاء الإضافة ومسح القيود التي لم تُحفظ بعد؟', { ok: 'إلغاء الإضافة', danger: true }))) return;
          clearTimeout(timer); dropDraft(); box.replaceChildren(); if (btn) btn.style.display = '';
        } }, 'إلغاء الإضافة'),
        h('button', { class: 'btn primary', onclick: save }, 'حفظ الإضافة')] });
    async function save(ev) {
      document.activeElement?.blur();
      await new Promise((r) => setTimeout(r, 20));
      let c;
      try { c = ed.collect(); } catch (err) { ed.showError(err.message, err.at); toast(err.message, 'bad'); return; }
      const sb = ev?.currentTarget; if (sb) sb.disabled = true;
      try {
        if (!(await confirmInvoiceIssues(ed))) return;
        const res = await rpc('post_batch_append', { p_batch: b.id, p_entries: c.payload }, 'accounting');
        clearTimeout(timer); dropDraft();
        const nos = res.entries.map((x) => x.entry_no);
        toast(`أُضيف ${nos.length} قيد للصفحة ${res.batch_no} — ${nos.length > 1 ? `القيود ${Math.min(...nos)} إلى ${Math.max(...nos)}` : `القيد ${nos[0]}`}`, 'ok');
        go(idx, res.entries[0]?.id);
      } catch (err) {
        if (/post_batch_append|function .* does not exist|Could not find the function/i.test(err.message)) {
          ed.showError('لم يُطبَّق تحديث قاعدة البيانات 041 بعد — شغّل الملف 041_entry_tools.sql في SQL Editor أولًا. القيود محفوظة كمسودة ولن تضيع.');
        } else ed.showServerError(err.message, c.clean);
        toast(err.message, 'bad');
      } finally { if (sb) sb.disabled = false; }
    }
    box.replaceChildren(h('div', { class: 'card', style: { marginTop: '14px', padding: '12px 12px 0' } },
      h('div', { style: { display: 'flex', gap: '10px', alignItems: 'baseline', flexWrap: 'wrap', marginBottom: '10px' } },
        h('strong', {}, `إضافة قيود للصفحة ${b.batch_no} — ${b.fiscal_year}`),
        h('span', { class: 'help' }, `تأخذ القيود الجديدة الأرقام التالية في سنة ${b.fiscal_year}، ويجب أن يكون تاريخها في السنة نفسها. القيود المحفوظة في الصفحة لا تتغير.`)),
      ed.el));
    setTimeout(() => { box.scrollIntoView({ block: 'start', behavior: 'smooth' }); box.querySelector('[data-f="desc"]')?.focus(); }, 60);
  }

  init();
}
