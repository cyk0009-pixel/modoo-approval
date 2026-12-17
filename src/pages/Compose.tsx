import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { RhwpEditor } from '@rhwp/editor';
import { unitShort, unitTitle, useAuth } from '../lib/auth';
import {
  aiDraft, createDraft, deleteDraft, deletePreset, download, ensureTemplates, getDoc, getPresets, savePresetLine, leaveBalance, saveDraft, submitDoc,
  type DraftFields,
} from '../lib/api';
import { docSheet } from '../lib/acct';
import { approvalColumns, bodyText, stripSigns, fieldNames, fmtDate, fmtDocDate, fmtKoDate, fmtLeaveRange, fmtLeaveRangeKo, leaveBoxes, openHwp, weekdaysBetween, coreReady } from '../lib/hwp';
import { errMsg } from '../lib/supabase';
import type { Doc, DocKind, LeaveBalance, LeaveInfo, Preset, Template } from '../lib/types';
import { DEDUCT_TYPES, KIND_LABEL, LEAVE_TYPES, SERIES_LABEL, drafterTitle, formatNo } from '../lib/types';
import { ComboSelect, DateInput } from '../components/KeyInputs';
import { toast, working } from '../components/Toast';
import HwpEditor from '../components/HwpEditor';
import LineEditor from '../components/LineEditor';
import Attachments from '../components/Attachments';
import Icon from '../components/Icon';
import { usePhone } from '../lib/usePhone';

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const HALF = new Set(['오전반차', '오후반차']);
const KIND_ORDER: DocKind[] = ['external', 'internal', 'leave', 'form'];
const DISCLOSE = ['공개', '부분공개', '비공개'];

export default function Compose() {
  const { me, people, settings, units, main } = useAuth();
  const [sp, setSp] = useSearchParams();
  const nav = useNavigate();
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [tpl, setTpl] = useState<Template | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [title, setTitle] = useState('');
  const [recipient, setRecipient] = useState('');
  const [disclose, setDisclose] = useState('공개');
  const [attNames, setAttNames] = useState<string[]>([]);
  const [unitId, setUnitId] = useState(me!.unit_id ?? main?.id ?? '');
  const [line, setLine] = useState<string[]>([]);
  const [coop, setCoop] = useState<string[]>([]);   // line 가운데 협조자
  const approvers = line.filter(id => !coop.includes(id));   // 결재칸을 쓰는 사람만
  // 첫 결재칸(기안자) 직위: 기본 '담당'(과장 이상이면 그 직위). 고치면 다음에도 그대로 쓴다
  const titleKey = `firstTitle:${me!.id}`;
  const [firstTitle, setFirstTitle] = useState(() => localStorage.getItem(titleKey) || drafterTitle(me!.position));
  const [names, setNames] = useState<Set<string>>(new Set());
  const [studio, setStudio] = useState<RhwpEditor | null>(null);
  const [leave, setLeave] = useState<LeaveInfo>({ type: '연차', start: today(), end: today(), days: 1, reason: '' });
  const [balance, setBalance] = useState<LeaveBalance | null>(null);
  const [ai, setAi] = useState<{ open: boolean; notes: string; busy: boolean; err?: string }>({ open: false, notes: '', busy: false });
  const [busy, setBusy] = useState('');
  const [ready, setReady] = useState(false);   // 편집기와 첫 문서가 열렸는지 (폰 안내 창)
  const phone = usePhone();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const loaded = useRef(false);

  const kind = tpl?.kind ?? 'internal';
  const isLeave = kind === 'leave';
  const unit = units.find(u => u.id === unitId) ?? main;
  const cols = approvalColumns(names);
  const byId = new Map(people.map(p => [p.id, p]));
  const activeUnits = units.filter(u => u.is_active || u.id === unitId);
  // 이 기관에서 쓸 수 있는 양식 (기관 전용 + 공통)
  const unitTemplates = (templates ?? []).filter(t => !t.unit_id || t.unit_id === unitId);
  const series = kind === 'external' ? 'external' : kind === 'internal' ? 'internal' : 'form';
  const noFormat = unit ? (series === 'external' ? unit.no_format_external : series === 'internal' ? unit.no_format_internal : unit.no_format_form) : '';

  // 한글 처리 프로그램(약 10MB)을 편집기(약 11MB)와 동시에 받기 시작한다. 예전에는 편집기가 다 뜬 뒤에야 받기 시작해 폰에서 두 배로 기다렸다
  useEffect(() => { coreReady().catch(() => {}); }, []);

  // 회계 결의서 결재 문서는 편집기를 기다리지 않고 바로 결의서 화면으로 보낸다
  useEffect(() => {
    const src = sp.get('copy') ?? sp.get('doc');
    if (!src) return;
    docSheet(src).then(sh => {
      if (!sh) return;
      loaded.current = true;
      if (sp.get('doc')) nav(`/acct/approve?doc=${src}`, { replace: true });
      else nav(sh.voucher_id ? `/acct?${new URLSearchParams({ book: sh.book_id, copy: sh.voucher_id })}` : `/doc/${src}`, { replace: true });
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    ensureTemplates(me!, units).then(ts => setTemplates(ts.filter(t => t.is_active))).catch(e => setMsg({ ok: false, text: errMsg(e) }));
    getPresets().then(setPresets).catch(() => {});
  }, []);

  // 휴가: 남은 연차 (신청 연도 기준)
  const leaveYear = Number(leave.start.slice(0, 4));
  useEffect(() => {
    if (!isLeave) return;
    leaveBalance(leaveYear).then(b => setBalance(b.find(x => x.user_id === me!.id) ?? null)).catch(() => {});
  }, [isLeave, leaveYear, me]);

  /** 기관명·발신명의 등 기관에 따라 달라지는 값 */
  const unitValues = useCallback((): Record<string, string> => ({
    기관명: unitTitle(unit, main), 발신명의: unit?.sender_title ?? '', 시행기관: unit?.name.replace(/^부설\s*/, '') ?? '',
    우편번호: unit?.zipcode ?? '', 주소: unit?.address ?? '', 홈페이지: unit?.homepage ?? '',
    전화번호: unit?.phone ?? '', 팩스: unit?.fax ?? '', 이메일: unit?.email ?? '',
  }), [unit, main]);

  /** 문서를 편집기에 열고 고정 값을 채운다 */
  const openInEditor = useCallback(async (bytes: Uint8Array, k: string) => {
    const h = await openHwp(bytes);
    const n = fieldNames(h);
    h.free();
    await studio!.loadFile(bytes.slice().buffer, '기안문.hwpx', { skipUnsavedGuard: true });
    setNames(n);
    const values: Record<string, string> = {
      ...unitValues(),
      기안자: k === 'leave' ? me!.name : `${me!.position} ${me!.name}`.trim(),
      기안일자: fmtDate(), 신청인: me!.name, 신청일: fmtKoDate(), 서식명: tplName.current,
      소속: [unitTitle(unit, main), me!.department].filter(Boolean).join(' '), 직책: me!.position,
      연락일자: `(${fmtDocDate()})`, 담당자: `${me!.name} ${me!.position}`.trim(),
    };
    await studio!.hwpctrl.batch(c => { for (const [key, v] of Object.entries(values)) if (n.has(key)) c.PutFieldText(key, v); });
    await studio!.notifySaved().catch(() => {});
  }, [studio, me, unit, main, unitValues]);

  const tplName = useRef('');
  const chooseTemplate = useCallback(async (t: Template) => {
    setTpl(t);
    tplName.current = t.kind === 'form' ? t.name.replace(/\s*\(.*\)$/, '') : '';
    setRecipient(t.kind === 'internal' || t.kind === 'leave' ? '내부결재' : '');
    if (t.kind === 'leave') setTitle(`휴가 신청 (${me!.name})`);
    setLine((t.default_line.length ? t.default_line : (presets[0]?.approvers ?? [])).filter(id => id !== me!.id));
    await openInEditor(await download('templates', t.file_path), t.kind);
  }, [openInEditor, presets, me]);

  // 편집기와 양식 목록이 준비되면: 기존 문서 이어쓰기, ?kind= 양식, 또는 첫 양식으로 새 기안
  useEffect(() => {
    if (!studio || !templates || loaded.current) return;
    loaded.current = true;
    const docId = sp.get('doc');
    (async () => {
      if (docId) {
        // 회계 결의서 결재 문서는 결의서 화면에서 고친다
        if (await docSheet(docId).catch(() => null)) { nav(`/acct/approve?doc=${docId}`, { replace: true }); return; }
        const { doc: d, steps } = await getDoc(docId);
        if (d.drafter_id !== me!.id || !['draft', 'rejected'].includes(d.status)) { nav(`/doc/${docId}`, { replace: true }); return; }
        const t = templates.find(x => x.id === d.template_id) ?? null;
        setDoc(d); setTpl(t); setTitle(d.title); setRecipient(d.recipient); setUnitId(d.unit_id);
        if (d.leave) setLeave({ reason: '', ...d.leave });
        setLine(steps.filter(s => s.step_no > 1).map(s => s.approver_id));
        setCoop(steps.filter(s => s.step_no > 1 && s.kind === 'coop').map(s => s.approver_id));
        if (steps[0]?.position) setFirstTitle(steps[0].position);
        // 반려 문서도 서명 전 원본(draft.hwpx)을 연다
        const base = t ?? templates.find(x => x.kind === d.kind && (!x.unit_id || x.unit_id === d.unit_id));
        if (!d.file_path && !base) throw new Error('이 문서에 맞는 양식이 없습니다');
        if (!t && base) setTpl(base);
        const bytes = d.file_path ? await download('docs', `${d.id}/draft.hwpx`).catch(() => download('docs', d.file_path!))
          : await download('templates', base!.file_path);
        await openInEditor(bytes, d.kind);
        if (d.status === 'rejected') setMsg({ ok: false, text: '반려된 문서입니다. 고친 뒤 다시 전송하세요.' });
        else if (d.reserved_no && !d.file_path) setMsg({ ok: true, text: `가지번호 ${d.reserved_no} 을(를) 땄습니다. 내용을 쓰고 결재를 올리면 이 번호와 원래 날짜로 완료됩니다.` });
      } else if (sp.get('copy')) {
        // 복사 후 편집: 예전 문서의 본문·제목·수신·결재선을 그대로 가져와 새 기안으로
        const src = sp.get('copy')!;
        // 회계 결의서 결재 문서면 결의서를 복사한다
        const sh = await docSheet(src).catch(() => null);
        if (sh) { nav(sh.voucher_id ? `/acct?${new URLSearchParams({ book: sh.book_id, copy: sh.voucher_id })}` : `/doc/${src}`, { replace: true }); return; }
        const { doc: d, steps } = await getDoc(src);
        const t = templates.find(x => x.id === d.template_id) ?? null;
        setTpl(t); tplName.current = t?.kind === 'form' ? t.name.replace(/\s*\(.*\)$/, '') : '';
        setTitle(d.title); setRecipient(d.recipient); setUnitId(d.unit_id);
        if (d.leave) setLeave({ reason: '', ...d.leave });
        setLine(steps.filter(s => s.step_no > 1).map(s => s.approver_id).filter(id => id !== me!.id));
        setCoop(steps.filter(s => s.step_no > 1 && s.kind === 'coop').map(s => s.approver_id));
        // 서명·문서번호가 들어가기 전 원본(draft.hwpx)을 쓴다
        const raw = await download('docs', `${d.id}/draft.hwpx`)
          .catch(() => (d.file_path ? download('docs', d.file_path) : t ? download('templates', t.file_path) : Promise.reject(new Error('복사할 문서 파일이 없습니다'))));
        // 서명 전 원본이 없거나 결재 후 다시 저장된 문서도 도장·서명·문서번호를 지우고 연다
        const h = await openHwp(raw);
        stripSigns(h);
        const bytes = h.exportHwpx();
        h.free();
        await openInEditor(bytes, d.kind);
        const n = new URLSearchParams(sp); n.delete('copy'); setSp(n, { replace: true });
        setMsg({ ok: true, text: `'${d.title}'을(를) 복사했습니다. 고친 뒤 저장하거나 전송하세요. (원래 문서는 그대로 있습니다)` });
      } else if (templates.length) {
        const want = sp.get('kind');
        const picked = templates.find(t => t.id === sp.get('tpl'));
        if (picked?.unit_id) setUnitId(picked.unit_id);
        const mine = templates.filter(t => !t.unit_id || t.unit_id === unitId);
        const first = picked ?? mine.find(t => t.kind === want) ?? mine.find(t => t.kind === 'internal') ?? mine[0];
        if (first) await chooseTemplate(first);
      }
    })().catch(e => setMsg({ ok: false, text: errMsg(e) })).finally(() => setReady(true));
  }, [studio, templates]); // eslint-disable-line react-hooks/exhaustive-deps

  // 작성 중에 '기안 생성하기'로 다른 양식을 고르면 그 양식으로 새로 연다
  const tplParam = sp.get('tpl');
  useEffect(() => {
    if (!loaded.current || !tplParam || doc || tplParam === tpl?.id) return;
    const t = templates?.find(x => x.id === tplParam);
    if (!t) return;
    if (t.unit_id) setUnitId(t.unit_id);
    chooseTemplate(t).catch(e => setMsg({ ok: false, text: errMsg(e) }));
  }, [tplParam]); // eslint-disable-line react-hooks/exhaustive-deps

  // 휴가 일수 자동 계산 (주말 제외, 반차 0.5일). 일수 칸은 직접 고칠 수 있다.
  const setLeaveDates = (patch: Partial<LeaveInfo>) => setLeave(l => {
    const n = { ...l, ...patch };
    if (HALF.has(n.type)) { n.end = n.start; n.days = 0.5; }
    else {
      if (n.end < n.start) n.end = n.start;
      if (!('days' in patch)) n.days = Math.max(weekdaysBetween(n.start, n.end), 1);
    }
    return n;
  });

  // 제목·수신·결재선·기관·휴가를 양식 누름틀에 바로 반영
  const fillLive = useCallback(async () => {
    if (!studio || !names.size) return;
    const v: Record<string, string> = { ...unitValues(), 제목: title, 수신: recipient, 공개구분: disclose, 직위1: firstTitle.trim() || drafterTitle(me!.position) };
    for (let i = 2; i <= cols; i++) { const p = byId.get(approvers[i - 2]); v[`직위${i}`] = p ? (p.position || p.name) : ''; }
    coop.filter(id => line.includes(id)).forEach((id, i) => { const p = byId.get(id); if (names.has(`협조직위${i + 1}`)) v[`협조직위${i + 1}`] = p ? (p.position || p.name) : ''; });
    if (isLeave) {
      v.휴가종류 = names.has('전체휴가일') ? leaveBoxes(leave.type) : leave.type;
      v.휴가기간 = names.has('전체휴가일') ? fmtLeaveRangeKo(leave.start, leave.end) : fmtLeaveRange(leave.start, leave.end);
      v.휴가일수 = `${leave.days}일`;
      if (balance) {
        const used = balance.used + balance.pending + (DEDUCT_TYPES.has(leave.type) ? Number(leave.days || 0) : 0);
        v.전체휴가일 = String(balance.quota); v.누적사용일 = String(used); v.잔여휴가일 = String(balance.quota - used);
      }
      if (leave.reason?.trim()) v.사유 = leave.reason.trim();
    }
    await studio.hwpctrl.batch(c => { for (const [k, val] of Object.entries(v)) if (names.has(k)) c.PutFieldText(k, val); });
  }, [studio, names, title, recipient, disclose, line, coop, cols, isLeave, leave, balance, unitValues, firstTitle]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(() => fillLive().catch(() => {}), 350); return () => clearTimeout(t); }, [fillLive]);

  /** 기관을 바꾸면 그 기관 전용 양식(같은 종류)으로 바꿔 연다 */
  function changeUnit(id: string) {
    setUnitId(id);
    if (!tpl?.unit_id || tpl.unit_id === id || doc) return;
    const next = (templates ?? []).find(t => t.kind === tpl.kind && t.unit_id === id) ?? (templates ?? []).find(t => t.kind === tpl.kind && !t.unit_id);
    if (next) chooseTemplate(next).catch(er => setMsg({ ok: false, text: errMsg(er) }));
  }

  /** 저장할 때 같이 기록: 기관, 공문 대장용 본문 글자, 휴가 정보 */
  async function fieldsFor(bytes: Uint8Array): Promise<DraftFields> {
    let text = '';
    if (isLeave) {
      text = `${leave.type} ${fmtLeaveRange(leave.start, leave.end)} (${leave.days}일)${leave.reason?.trim() ? `\n사유: ${leave.reason.trim()}` : ''}`;
    } else {
      const h = await openHwp(bytes);
      text = bodyText(h, [unitTitle(unit, main), unit?.sender_title ?? '']);
      h.free();
    }
    return {
      title: title.trim() || '(제목 없음)', recipient, unit_id: unitId, body_text: text,
      leave: isLeave ? { type: leave.type, start: leave.start, end: leave.end, days: Number(leave.days), reason: leave.reason?.trim() || undefined } : null,
    };
  }

  async function ensureDoc() {
    if (doc) return doc;
    const d = await createDraft({ template_id: tpl?.id ?? null, kind, title: title.trim() || '(제목 없음)', recipient, unit_id: unitId });
    setDoc(d);
    return d;
  }

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setMsg(null);
    try { await working(fn(), label); } catch (e) { setMsg({ ok: false, text: errMsg(e) }); toast(errMsg(e), false); }
    setBusy('');
  }

  const save = () => run('저장 중…', async () => {
    await fillLive();
    const d = await ensureDoc();
    const bytes = await studio!.exportHwpx();
    setDoc(await saveDraft(d, bytes, await fieldsFor(bytes)));
    await studio!.notifySaved().catch(() => {});
    nav(`/compose?doc=${d.id}`, { replace: true });
    setMsg({ ok: true, text: '임시저장했습니다.' });
    toast('저장되었습니다');
  });

  const submit = () => run('전송 중…', async () => {
    if (!title.trim()) throw new Error('제목을 입력하세요');
    if (!line.length) throw new Error('결재자를 1명 이상 지정하세요');
    if (cols > 0 && approvers.length > cols - 1) throw new Error(`이 양식의 결재칸은 ${cols}칸입니다. 결재자를 줄이세요.`);
    if (!approvers.length) throw new Error('결재자를 1명 이상 넣으세요 (협조자만으로는 올릴 수 없습니다)');
    if (coop.includes(line[line.length - 1])) throw new Error('협조자는 최종 결재자 앞에 두세요. 마지막 차례는 결재자여야 합니다.');
    if (isLeave && !(Number(leave.days) > 0)) throw new Error('휴가 일수를 확인하세요');
    if (!confirm(`결재선: ${[`${firstTitle.trim() || '담당'} ${me!.name}`, ...line.map(id => { const p = byId.get(id); return p ? `${p.position} ${p.name}${coop.includes(id) ? '(협조)' : ''}`.trim() : ''; })].join(' → ')}\n\n전송하면 내 결재(기안)가 끝나고 ${byId.get(line[0])?.name ?? '다음 결재자'}님에게 결재가 넘어갑니다. 전송할까요?`)) return;
    await fillLive();
    const d = await ensureDoc();
    const bytes = await studio!.exportHwpx();
    const saved = await saveDraft(d, bytes, await fieldsFor(bytes));   // 서명 전 원본 보관 (반려 시 이어서 고침)
    await submitDoc(saved, bytes, line, me!, settings!, firstTitle.trim() || drafterTitle(me!.position), coop.filter(id => line.includes(id)));
    localStorage.setItem(titleKey, firstTitle.trim());
    toast('결재를 올렸습니다');
    await studio!.notifySaved().catch(() => {});
    nav(`/doc/${d.id}`);
  });

  const remove = () => run('삭제 중…', async () => {
    if (!doc || !confirm('임시저장 문서를 삭제할까요?')) return;
    await deleteDraft(doc);
    nav('/box/mine?status=draft');
  });

  /** 지금 결재선을 이름 붙여 저장. 같은 이름이 있으면 덮어쓴다 */
  const addPreset = (name: string) => run('', async () => {
    const { preset, replaced } = await savePresetLine(presets, name, line);
    setPresets(ps => replaced ? ps.map(x => x.id === preset.id ? preset : x) : [...ps, preset]);
    setMsg({ ok: true, text: `'${name}' 결재선을 ${replaced ? '고쳐 ' : ''}저장했습니다. 다음 기안부터 바로 불러올 수 있습니다.` });
  });

  async function makeAiDraft() {
    if (!title.trim()) { setMsg({ ok: false, text: '제목을 먼저 입력하세요' }); return; }
    if (!confirm('편집기의 본문 칸을 AI 초안으로 채웁니다. 본문 칸에 쓴 내용은 바뀝니다. 계속할까요?')) return;
    setAi(a => ({ ...a, busy: true, err: '' })); setMsg(null);
    try {
      const r = await aiDraft({ title: title.trim(), kind, recipient, org: unitTitle(unit, main), notes: ai.notes.trim(), attachments: attNames });
      await studio!.hwpctrl.batch(c => c.PutFieldText('본문', r.body));
      setAi(a => ({ ...a, open: false, busy: false, err: '' }));
      toast('AI 초안을 넣었습니다');
      setMsg({ ok: true, text: r.mock ? 'AI 초안(개발용 예시)을 넣었습니다.' : 'AI 초안을 넣었습니다. ○○ 표시된 곳을 채우고 내용을 꼭 확인하세요.' });
    } catch (e) {
      setAi(a => ({ ...a, busy: false, err: errMsg(e) }));
      toast('AI 초안을 만들지 못했습니다', false);
    }
  }

  const afterLeave = balance && DEDUCT_TYPES.has(leave.type) ? balance.remaining - balance.pending - Number(leave.days || 0) : null;

  return (
    <div className="compose">
      {phone && !ready && <EditorWait />}
      <div className="compose-form">
        <label className="f-tpl">양식
          <select value={tpl?.id ?? ''} disabled={!!doc || !unitTemplates.length}
            onChange={e => { const t = templates!.find(x => x.id === e.target.value); if (t && confirm('양식을 바꾸면 작성한 내용이 지워집니다. 바꿀까요?')) chooseTemplate(t).catch(er => setMsg({ ok: false, text: errMsg(er) })); }}>
            {KIND_ORDER.map(k => {
              const ts = unitTemplates.filter(t => t.kind === k);
              return ts.length ? <optgroup key={k} label={KIND_LABEL[k]}>{ts.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup> : null;
            })}
          </select>
        </label>
        {activeUnits.length > 1 && (
          <label className="f-unit">기관
            <select value={unitId} disabled={!!doc && !!tpl?.unit_id} title={doc && tpl?.unit_id ? '기관 전용 양식으로 저장한 문서는 기관을 바꿀 수 없습니다' : ''}
              onChange={e => changeUnit(e.target.value)}>
              {activeUnits.map(u => <option key={u.id} value={u.id}>{u.is_main ? `${u.name} (본회)` : u.name}</option>)}
            </select>
          </label>
        )}
        <label className="f-title">제목
          <span className="title-row">
            <input value={title} onChange={e => setTitle(e.target.value)} placeholder="제목을 입력하세요" />
            {names.has('본문') && <button type="button" className="btn ai-btn" onClick={() => setAi(a => ({ ...a, open: !a.open }))}><Icon name="spark" size={16} />AI 초안</button>}
          </span>
        </label>
        {names.has('수신') && !isLeave && <label className="f-to">수신<input value={recipient} onChange={e => setRecipient(e.target.value)} placeholder={kind === 'external' ? '예: 원장, 수신자 참조' : '내부결재'} /></label>}
        {names.has('공개구분') && <label className="f-open">공개<select value={disclose} onChange={e => setDisclose(e.target.value)}>{DISCLOSE.map(x => <option key={x}>{x}</option>)}</select></label>}
      </div>
      {ai.open && (
        <div className="ai-panel">
          <textarea rows={2} value={ai.notes} onChange={e => setAi(a => ({ ...a, notes: e.target.value }))}
            placeholder="(선택) 꼭 들어갈 내용: 예) 12월 20일 오후 2시, 본회 대회의실, 회원기관 30곳 대상, 예산 200만원" />
          <button className="btn primary" disabled={ai.busy} onClick={makeAiDraft}>{ai.busy ? '쓰는 중…' : '본문 만들기'}</button>
          <span className="muted small">제목{ai.notes ? '과 요점' : ''}으로 공문 본문 초안을 씁니다. 모르는 값은 ○○로 남깁니다.</span>
          {ai.err && <div className="error ai-err">{ai.err}</div>}
        </div>
      )}
      {ai.busy && (
        <div className="ai-modal" role="alertdialog" aria-live="assertive" aria-label="AI 초안 작성 중">
          <div className="ai-modal-box">
            <span className="spinner" aria-hidden />
            <b>AI가 공문 본문을 쓰는 중입니다</b>
            <span className="muted small">보통 10~20초 걸립니다. 창을 닫지 말고 기다려 주세요.</span>
          </div>
        </div>
      )}
      {templates && !templates.length && (
        <div className="notice warn">아직 공문 양식이 없습니다. 관리자가 한 번 로그인해 '기안 생성하기'를 누르면 기본 양식이 자동으로 설치됩니다.</div>
      )}
      <div className="compose-body">
        <HwpEditor onReady={setStudio} />
        <aside className="side-panel">
          {doc?.reserved_no
            ? <div className="series-note reserved"><b>가지번호 {doc.reserved_no}</b> · 결재가 끝나면 이 번호와 <b>{doc.reserved_date?.replace(/-/g, '.')}.</b> 날짜로 완료됩니다</div>
            : tpl && unit && <div className="series-note"><b>{unitShort(unit)} {SERIES_LABEL[series]}</b> · 결재가 끝나면 <b>{formatNo(noFormat)}</b> 같은 번호가 붙습니다</div>}
          {isLeave && (
            <section className="leave-box">
              <h3>휴가 내용</h3>
              <label>종류 <small className="muted">(글자를 치고 Tab: 예) 연, ㅇㅊ, 오후)</small>
                <ComboSelect options={LEAVE_TYPES.map(t => ({ id: t, label: t }))} value={leave.type} onChange={v => v && setLeaveDates({ type: v })} />
              </label>
              <div className="row gap">
                <label>시작<DateInput value={leave.start} onChange={v => setLeaveDates({ start: v })} /></label>
                {!HALF.has(leave.type) && <label>끝<DateInput value={leave.end} onChange={v => setLeaveDates({ end: v })} /></label>}
              </div>
              <p className="muted small">날짜는 1224, 12/24, 2026-12-24 처럼 숫자로 쳐도 됩니다.</p>
              <label>일수 <small className="muted">(주말 빼고 자동 계산 · 공휴일은 직접 고치세요)</small>
                <input type="number" step="0.5" min="0.5" value={leave.days} onChange={e => setLeaveDates({ days: Number(e.target.value) })} />
              </label>
              <label>사유<input value={leave.reason ?? ''} onChange={e => setLeave(l => ({ ...l, reason: e.target.value }))} placeholder="예: 개인 사정" /></label>
              {balance && (
                <div className="leave-calc">
                  {DEDUCT_TYPES.has(leave.type) ? <>
                    연차 {balance.quota}일 · 사용 {balance.used}일{balance.pending ? ` · 결재 중 ${balance.pending}일` : ''}
                    <br />이번 신청 후 남는 연차 <b className={afterLeave! < 0 ? 'neg' : ''}>{afterLeave}일</b>
                  </> : <>{leave.type}는 연차에서 빼지 않습니다. (남은 연차 {balance.remaining}일)</>}
                </div>
              )}
            </section>
          )}
          <h3>결재선</h3>
          <label className="first-title">내 결재칸 직위
            <input value={firstTitle} onChange={e => setFirstTitle(e.target.value)} maxLength={10} placeholder="담당" />
            <small className="muted">결재란 첫 칸에 이 직위로 들어갑니다 (예: 담당, 과장)</small>
          </label>
          <LineEditor me={me!} people={people} value={line} onChange={setLine} coop={coop} onCoop={setCoop} max={cols > 0 ? cols - 1 : 8}
            presets={presets} onSavePreset={addPreset} onDeletePreset={p => run('', async () => {
              if (!confirm(`'${p.name}' 결재선을 삭제할까요?`)) return;
              await deletePreset(p.id); setPresets(ps => ps.filter(x => x.id !== p.id));
            })} />
          <p className="muted small">결재자를 더하거나 빼고 순서를 바꿀 수 있습니다. 전송하기를 누르면 내 결재(기안)가 끝나고 위에서부터 차례로 결재가 넘어갑니다.</p>
          {cols === 0 && names.size > 0 && <p className="muted small">이 양식에는 결재칸이 없습니다. 결재 기록은 전자결재에 남고, 문서는 결재칸 없이 나갑니다.</p>}
          {!isLeave && <p className="muted small">본문은 편집기에서 직접 쓰거나, PC 한글 문서에서 복사해 붙여넣으세요.</p>}
          <Attachments doc={doc} editable={!doc || ['draft', 'rejected'].includes(doc.status)} maxKb={settings!.attach_max_kb}
            ensureDoc={async () => { const d = await ensureDoc(); nav(`/compose?doc=${d.id}`, { replace: true }); return d; }} onNames={setAttNames} />
          {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}
          <div className="side-actions">
            {doc?.status === 'draft' && <button className="btn ghost" disabled={!!busy} onClick={remove}>삭제</button>}
            <button className="btn" disabled={!!busy || !studio || !names.size} onClick={save}>임시저장</button>
            <button className="btn primary" disabled={!!busy || !studio || !names.size} onClick={submit} title="내 결재(기안)를 마치고 다음 결재자에게 보냅니다"><Icon name="send" size={16} />{busy || '전송하기'}</button>
          </div>
        </aside>
      </div>
    </div>
  );
}

/** 폰: 한글 편집기를 처음 띄우는 동안(약 20MB를 받음) 작은 안내 창 */
function EditorWait() {
  const [sec, setSec] = useState(0);
  const [hide, setHide] = useState(false);
  useEffect(() => { const t = setInterval(() => setSec(s => s + 1), 1000); return () => clearInterval(t); }, []);
  if (hide) return null;
  return (
    <div className="ed-wait-dim" role="status" aria-live="polite">
      <div className="ed-wait">
        <div className="spinner" aria-hidden />
        <b>한글 기안기를 준비하고 있습니다</b>
        <p>휴대폰에서는 처음 여는 데 몇 초에서 십몇 초쯤 걸립니다. 잠시만 기다려 주세요.</p>
        <small className="muted">{sec}초{sec >= 20 ? ' · 인터넷이 느리면 더 걸릴 수 있습니다' : ''}</small>
        {sec >= 30 && <button className="btn small ghost" onClick={() => setHide(true)}>안내 닫기</button>}
      </div>
    </div>
  );
}
