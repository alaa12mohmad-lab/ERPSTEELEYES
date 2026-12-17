// جاهزية الإقفال (ملاحظة 29): فحوصات قراءة فقط لكل شركة قبل قيد الإقفال — لا تغيّر أي قيد أو رصيد
//   الأحمر يُحل قبل الإقفال، والأصفر يُراجع، و«للعلم» للمطابقة اليدوية (الجرد، كشف البنك، العهد)
import { core, acc, rpc } from '../../shared/sb.js';
import { h, fmt, modal, toast } from '../../shared/ui.js';
import { state } from '../../shared/state.js';
import { companySelect, today } from './lookups.js';
import { frame } from './reports.js';
import { openEntry } from './register.js';

const ST = {
  bad: ['bad', 'خطأ'], warn: ['warn', 'مراجعة'], ok: ['ok', 'سليم'], info: ['', 'للعلم'],
};
const ZERO_KEY = 'closing.zero_accounts';

export function renderReadiness(el) {
  let co = state.selectedCompanies.length === 1 ? state.selectedCompanies[0] : (state.selectedCompanies[0] || state.companies()[0]?.id);
  const coSel = companySelect((v) => { co = v; go(); });
  const year = h('input', { class: 'input', type: 'number', min: 2020, max: 2100, value: Number(today().slice(0, 4)), style: { width: '90px' } });
  year.addEventListener('change', () => go());

  const go = frame(el, [h('label', {}, 'الشركة '), coSel, h('label', {}, 'السنة '), year], async (out) => {
    const y = Number(year.value);
    const rows = await rpc('closing_readiness', { p_company: co, p_year: y }, 'accounting');
    const cnt = (s) => rows.filter((r) => r.status === s).length;
    const bad = cnt('bad'), warn = cnt('warn');
    out.append(
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi main' }, h('small', {}, 'النتيجة'), h('b', {}, bad ? `${bad} خطأ قبل الإقفال` : warn ? 'جاهزة مع ملاحظات' : 'جاهزة للإقفال ✓'),
          h('span', {}, `${rows.length} فحص — ${state.companyName(co)} ${y}`)),
        h('div', { class: 'kpi' }, h('small', {}, 'أخطاء'), h('b', { class: bad ? 'bad' : '' }, String(bad))),
        h('div', { class: 'kpi' }, h('small', {}, 'للمراجعة'), h('b', {}, String(warn)))),
      h('p', { class: 'help' }, `الفحص حتى 31/12/${y} — قراءة فقط ولا يغيّر أي شيء. اضغط أي بند لعرض تفاصيله، ورقم القيد يفتح القيد.`));

    let grp = null; const trs = [];
    for (const r of rows) {
      if (r.grp !== grp) { grp = r.grp; trs.push(h('tr', { class: 'fin-header' }, h('td', { colspan: 4 }, grp))); }
      const [cls, label] = ST[r.status] || ST.info;
      const list = r.samples || [];
      const det = h('div', { style: { display: 'none', marginTop: '6px' } },
        list.length ? h('table', { class: 'grid report', style: { margin: 0 } }, h('tbody', {}, list.map((s) => h('tr', {},
          h('td', { style: { width: '130px' } }, s.e ? h('a', { href: 'javascript:void 0', onclick: (ev) => { ev.stopPropagation(); openEntry(s.e, { onChange: go }); } }, s.ref) : (s.ref || '')),
          h('td', { style: { whiteSpace: 'normal' } }, s.label || ''),
          h('td', { class: 'num' + (Number(s.amount) < 0 ? ' neg' : ''), style: { width: '120px' } }, s.amount === undefined || s.amount === null ? '' : fmt.num(s.amount)))))) : null,
        list.length && r.items > list.length ? h('div', { class: 'help' }, `أول ${list.length} من ${r.items}`) : null,
        r.code === 'zero_accounts' ? h('div', { style: { marginTop: '6px' } },
          h('button', { class: 'btn sm', onclick: (ev) => { ev.stopPropagation(); editZero(list); } }, 'تعديل القائمة')) : null);
      const open = list.length || r.code === 'zero_accounts';
      trs.push(h('tr', { style: { cursor: open ? 'pointer' : 'default' }, 'data-code': r.code,
        onclick: () => { if (open) det.style.display = det.style.display ? '' : 'none'; } },
        h('td', { style: { width: '64px', textAlign: 'center', paddingInline: '6px' } }, h('span', { class: 'badge ' + cls }, label)),
        h('td', { style: { whiteSpace: 'normal' } }, h('b', {}, r.title), h('div', { class: 'help', style: { margin: '2px 0 0' } }, r.detail), det),
        h('td', { class: 'num' + (Number(r.amount) < 0 ? ' neg' : ''), style: { width: '110px' } }, r.amount === null || Number(r.amount) === 0 ? '' : fmt.num(r.amount)),
        h('td', { class: 'num', style: { width: '60px' } }, r.items ? String(r.items) : '')));
    }
    out.append(h('div', { class: 'card', style: { overflowX: 'auto' } }, h('table', { class: 'grid report' }, h('tbody', {}, trs))));

    const aoa = [['القسم', 'الفحص', 'الحالة', 'التفاصيل', 'المبلغ', 'العدد', 'المرجع', 'البيان', 'مبلغ السطر']];
    for (const r of rows) {
      const head = [r.grp, r.title, (ST[r.status] || ST.info)[1], r.detail, r.amount === null ? '' : Number(r.amount), r.items ?? ''];
      if (!(r.samples || []).length) aoa.push([...head, '', '', '']);
      else (r.samples || []).forEach((s, i) => aoa.push([...(i ? ['', '', '', '', '', ''] : head), s.ref || '', s.label || '', s.amount ?? '']));
    }
    return { name: `جاهزية الإقفال ${state.companyName(co)} ${y}`, aoa, print: { title: `جاهزية الإقفال ${y}` } };
  });

  // الحسابات التي يجب أن يكون رصيدها صفرًا آخر السنة — إعداد لكل شركة (للمدير)
  async function editZero(current) {
    if (!state.profile?.is_admin) { toast('تعديل القائمة للمدير فقط', 'warn'); return; }
    const m = modal({ title: 'الحسابات التي يجب أن تكون صفرًا آخر السنة', size: 'wide' });
    const [{ data: accs, error }, { data: st }] = await Promise.all([
      acc.from('accounts').select('code, name').eq('company_id', co).eq('is_postable', true).eq('status', 'active').order('code'),
      core.from('settings').select('id, value').eq('key', ZERO_KEY).eq('company_id', co).eq('status', 'active').maybeSingle()]);
    if (error) { m.body.append(h('p', { class: 'notice bad' }, error.message)); return; }
    const chosen = new Set(Array.isArray(st?.value) ? st.value : current.map((s) => s.ref));
    const q = h('input', { class: 'input', placeholder: 'بحث بالكود أو الاسم', style: { marginBottom: '8px' } });
    const list = h('div', { style: { maxHeight: '55vh', overflow: 'auto' } });
    const draw = () => {
      const t = q.value.trim();
      list.replaceChildren(...accs.filter((a) => !t || a.code.includes(t) || a.name.includes(t) || chosen.has(a.code))
        .sort((a, b) => chosen.has(b.code) - chosen.has(a.code) || a.code.localeCompare(b.code))
        .map((a) => h('label', { style: { display: 'flex', gap: '8px', padding: '3px 0' } },
          h('input', { type: 'checkbox', checked: chosen.has(a.code), onchange: (ev) => { if (ev.target.checked) chosen.add(a.code); else chosen.delete(a.code); } }),
          h('span', { dir: 'ltr', style: { minWidth: '80px' } }, a.code), h('span', {}, a.name))));
    };
    q.addEventListener('input', draw); draw();
    m.body.append(h('p', { class: 'help', style: { marginTop: 0 } },
      'حسابات وسيطة أو مؤقتة (مثل 210403) لازم رصيدها يبقى صفر قبل الإقفال. الاختيار يخص هذه الشركة فقط، ولا يغيّر أي رصيد.'), q, list);
    m.foot.append(
      h('button', { class: 'btn primary', onclick: async () => {
        const value = [...chosen].sort();
        const { error: e } = st?.id
          ? await core.from('settings').update({ value }).eq('id', st.id)
          : await core.from('settings').insert({ key: ZERO_KEY, company_id: co, value, description: 'جاهزية الإقفال: حسابات يجب أن يكون رصيدها صفرًا آخر السنة' });
        if (e) { toast(e.message, 'bad'); return; }
        m.close(); toast('حُفظت القائمة', 'ok'); go();
      } }, 'حفظ'),
      h('button', { class: 'btn', onclick: () => m.close() }, 'إلغاء'));
  }

  go();
}
