import { useEffect, useState } from 'react';
import { toast, working } from '../../components/Toast';
import { useAuth } from '../../lib/auth';
import { createUser, deleteUser, resetPassword, updateProfile } from '../../lib/api';
import { errMsg } from '../../lib/supabase';
import type { Profile } from '../../lib/types';
import { PageHead } from '../../components/common';
import { getBooks, saveBook, type Book } from '../../lib/acct';

const empty = { login_id: '', name: '', position: '', department: '', unit_id: '', password: '', is_admin: false };

export default function AdminUsers() {
  const { me, people, settings, units, main, reload } = useAuth();
  const multiUnit = units.length > 1;
  const teamOptions = (cur: string) => <>
    <option value="">(없음)</option>
    {settings!.teams.map(t => <option key={t}>{t}</option>)}
    {cur && !settings!.teams.includes(cur) && <option>{cur}</option>}
  </>;
  const [form, setForm] = useState(empty);
  const [bulk, setBulk] = useState({ text: '', password: '' });
  /** 한 줄에 '직위 이름 아이디' (공백·쉼표·콜론으로 구분) */
  const parseBulk = (t: string) => t.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const [position = '', name = '', login_id = ''] = l.split(/[\s,:\t]+/).filter(Boolean);
    return { position, name, login_id: login_id.toLowerCase() };
  });
  const [edit, setEdit] = useState<Record<string, Partial<Profile>>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const admins = people.filter(p => p.is_admin && p.is_active).length;

  const run = async (fn: () => Promise<string>) => {
    setMsg(null);
    try { const t = await working(fn()); setMsg({ ok: true, text: t }); toast(t); } catch (e) { setMsg({ ok: false, text: errMsg(e) }); toast(errMsg(e), false); }
  };
  const val = <K extends keyof Profile>(p: Profile, k: K) => (edit[p.id]?.[k] ?? p[k]) as Profile[K];
  const set = (p: Profile, patch: Partial<Profile>) => setEdit(e => ({ ...e, [p.id]: { ...e[p.id], ...patch } }));

  async function save(p: Profile) {
    const patch = edit[p.id];
    if (!patch) return;
    await run(async () => {
      if (p.id === me!.id && (patch.is_admin === false || patch.is_active === false)) throw new Error('자기 자신의 관리자 권한이나 사용 여부는 바꿀 수 없습니다');
      await updateProfile(p.id, patch);
      setEdit(e => { const n = { ...e }; delete n[p.id]; return n; });
      await reload();
      return `${p.name} 정보를 저장했습니다.`;
    });
  }

  return (
    <div className="page">
      <PageHead title="직원 관리" sub={`직원 ${people.length}명 · 관리자 ${admins}명. 관리자는 여러 명 지정할 수 있습니다.`} />
      {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}
      <section className="panel">
        <h2>직원 추가</h2>
        <form className="form-grid" onSubmit={e => {
          e.preventDefault();
          run(async () => {
            const { unit_id, ...u } = form;
            const r = await createUser(u) as { id?: string };
            if (r?.id && unit_id && unit_id !== main?.id) await updateProfile(r.id, { unit_id });
            setForm(empty); await reload();
            return `${form.name} 계정을 만들었습니다. 아이디·비밀번호를 본인에게 알려 주세요.`;
          });
        }}>
          <label>아이디<input value={form.login_id} onChange={e => setForm({ ...form, login_id: e.target.value })} placeholder="영문 소문자·숫자" /></label>
          <label>이름<input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
          <label>직위<input value={form.position} onChange={e => setForm({ ...form, position: e.target.value })} placeholder="예: 사회복지사, 팀장" /></label>
          {multiUnit && <label>기관<select value={form.unit_id || main?.id} onChange={e => setForm({ ...form, unit_id: e.target.value })}>
            {units.filter(u => u.is_active).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select></label>}
          <label>팀<select value={form.department} onChange={e => setForm({ ...form, department: e.target.value })}>{teamOptions(form.department)}</select></label>
          <label>처음 비밀번호<input type="text" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} placeholder="8자 이상" autoComplete="off" /></label>
          <label className="inline"><input type="checkbox" checked={form.is_admin} onChange={e => setForm({ ...form, is_admin: e.target.checked })} /> 관리자</label>
          <button className="btn primary" disabled={!form.login_id || !form.name || !form.password}>추가</button>
        </form>
      </section>
      <details className="panel bulk-add">
        <summary><h2>여러 명 한꺼번에 추가</h2></summary>
        <p className="muted small">한 줄에 한 명씩 <b>직위 이름 아이디</b> 순서로 적습니다(예: <code>과장 홍길동 hgd</code>). 처음 비밀번호는 모두 같게 만들고, 본인이 '내 정보'에서 바꿉니다.</p>
        <textarea rows={8} value={bulk.text} onChange={e => setBulk({ ...bulk, text: e.target.value })} placeholder={'회장 홍길동 hgd\n사무총장 김철수 kcs'} />
        <div className="row gap">
          <label className="inline">처음 비밀번호<input type="text" autoComplete="off" value={bulk.password} onChange={e => setBulk({ ...bulk, password: e.target.value })} placeholder="8자 이상" /></label>
          <button className="btn primary" disabled={!bulk.text.trim() || bulk.password.length < 8} onClick={() => run(async () => {
            const list = parseBulk(bulk.text);
            const bad = list.filter(u => !u.name || !u.login_id);
            if (bad.length) throw new Error(`'직위 이름 아이디' 세 가지가 다 있어야 합니다: ${bad.map(u => u.position).join(', ')}`);
            const done: string[] = [], fail: string[] = [];
            for (const [i, u] of list.entries()) {
              try {
                const r = await createUser({ ...u, department: '', password: bulk.password, is_admin: false }) as { id?: string };
                if (r?.id) await updateProfile(r.id, { sort_order: i + 1 });
                done.push(u.name);
              } catch (e) { fail.push(`${u.name}(${errMsg(e)})`); }
            }
            await reload();
            if (!fail.length) setBulk({ text: '', password: '' });
            return `${done.length}명 추가했습니다.${fail.length ? ` 못 만든 계정: ${fail.join(', ')}` : ''}`;
          })}>{parseBulk(bulk.text).length || ''}명 추가</button>
        </div>
      </details>
      <section className="panel">
        <table className="grid edit-grid">
          <thead><tr><th>아이디</th><th>이름</th><th>직위 (결재란 표시)</th>{multiUnit && <th>기관</th>}<th>팀</th><th>순서</th><th>관리자</th><th title="현금출납부·집계를 보고 기록">회계</th><th title="남은 결재를 생략하고 최종 결재 (예: 사무총장)">전결</th><th>사용</th><th></th></tr></thead>
          <tbody>
            {people.map(p => (
              <tr key={p.id} className={p.is_active ? '' : 'inactive'}>
                <td>{p.login_id}</td>
                <td><input value={val(p, 'name')} onChange={e => set(p, { name: e.target.value })} /></td>
                <td><input value={val(p, 'position')} onChange={e => set(p, { position: e.target.value })} /></td>
                {multiUnit && <td><select value={val(p, 'unit_id') ?? main?.id} onChange={e => set(p, { unit_id: e.target.value === main?.id ? null : e.target.value })}>
                  {units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select></td>}
                <td><select value={val(p, 'department')} onChange={e => set(p, { department: e.target.value })}>{teamOptions(val(p, 'department'))}</select></td>
                <td className="w-num"><input type="number" value={val(p, 'sort_order')} onChange={e => set(p, { sort_order: Number(e.target.value) })} /></td>
                <td className="w-chk"><input type="checkbox" checked={val(p, 'is_admin')} onChange={e => set(p, { is_admin: e.target.checked })} /></td>
                <td className="w-chk"><input type="checkbox" checked={val(p, 'is_admin') || val(p, 'can_account')} disabled={val(p, 'is_admin')} title={val(p, 'is_admin') ? '관리자는 항상 회계를 볼 수 있습니다' : '회계 담당'} onChange={e => set(p, { can_account: e.target.checked })} /></td>
                <td className="w-chk"><input type="checkbox" checked={!!val(p, 'can_delegate')} title="전결권" onChange={e => set(p, { can_delegate: e.target.checked })} /></td>
                <td className="w-chk"><input type="checkbox" checked={val(p, 'is_active')} onChange={e => set(p, { is_active: e.target.checked })} /></td>
                <td className="w-act nowrap">
                  <button className="btn small primary" disabled={!edit[p.id]} onClick={() => save(p)}>저장</button>{' '}
                  <button className="btn small ghost" onClick={() => {
                    const pw = prompt(`${p.name}의 새 비밀번호 (8자 이상)`);
                    if (pw) run(async () => { await resetPassword(p.id, pw); return `${p.name}의 비밀번호를 바꿨습니다. 본인에게 알려 주세요.`; });
                  }}>비밀번호 초기화</button>{' '}
                  {p.id !== me!.id && <button className="btn small ghost danger-text" onClick={() => {
                    if (!confirm(`${p.name}(${p.login_id}) 계정을 지울까요? 되돌릴 수 없습니다.\n결재·회계 기록이 있는 직원은 지워지지 않으니 '사용'을 꺼 주세요.`)) return;
                    run(async () => { await deleteUser(p.id); await reload(); return `${p.name} 계정을 지웠습니다.`; });
                  }}>삭제</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">퇴사한 직원은 '사용'을 끄세요(로그인 막힘, 지난 결재 기록은 그대로). 삭제는 잘못 만든 계정처럼 기록이 하나도 없는 계정만 됩니다.</p>
      </section>
      <BookStaff run={run} />
    </div>
  );
}

/** 회계시설마다 회계담당자·지출원: 정해 두면 결의서를 쓸 때 바로 들어간다 */
function BookStaff({ run }: { run: (fn: () => Promise<string>) => Promise<void> }) {
  const { people, reload } = useAuth();
  const [books, setBooks] = useState<Book[]>([]);
  const [edit, setEdit] = useState<Record<string, Partial<Book>>>({});
  const load = () => getBooks().then(b => setBooks(b.filter(x => x.is_active))).catch(() => {});
  useEffect(() => { load(); }, []);
  if (!books.length) return null;
  const active = people.filter(p => p.is_active);
  const pick = (b: Book, k: 'clerk_id' | 'payer_id') => (
    <select value={(edit[b.id]?.[k] !== undefined ? edit[b.id][k] : b[k]) ?? ''} onChange={e => setEdit(x => ({ ...x, [b.id]: { ...x[b.id], [k]: e.target.value || null } }))}>
      <option value="">(정하지 않음)</option>
      {active.map(p => <option key={p.id} value={p.id}>{p.name} ({p.position || '직위 없음'})</option>)}
    </select>
  );
  return (
    <section className="panel">
      <h2>회계담당자 · 지출원</h2>
      <p className="muted small">회계시설(장부)마다 정해 두면 결의서를 쓸 때 지출원 칸에 바로 들어갑니다. 회계담당자에게는 회계 권한이 함께 켜집니다. 결재란 칸과 결재자는 회계 › 회계 설정 › 회계시설에서 고칩니다.</p>
      <table className="grid edit-grid">
        <thead><tr><th>회계시설</th><th>회계담당자 (결의서 쓰는 사람)</th><th>지출원</th><th>결재선</th><th /></tr></thead>
        <tbody>
          {books.map(b => (
            <tr key={b.id}>
              <td className="strong">{b.name}</td>
              <td>{pick(b, 'clerk_id')}</td>
              <td>{pick(b, 'payer_id')}</td>
              <td className="muted small">{b.approval_titles.slice(1).map((t, i) => people.find(p => p.id === b.approval_people?.[i])?.name ?? t).join(' → ')}</td>
              <td className="w-act"><button className="btn small primary" disabled={!edit[b.id]} onClick={() => run(async () => {
                const patch = edit[b.id];
                await saveBook({ ...b, ...patch });
                const clerk = people.find(p => p.id === (patch.clerk_id !== undefined ? patch.clerk_id : b.clerk_id));
                if (clerk && !clerk.is_admin && !clerk.can_account) { await updateProfile(clerk.id, { can_account: true }); await reload(); }
                setEdit(x => { const n = { ...x }; delete n[b.id]; return n; });
                await load();
                return `${b.name} 회계담당자·지출원을 저장했습니다.`;
              })}>저장</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
