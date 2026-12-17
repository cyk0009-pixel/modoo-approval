import { Navigate, Route, Routes } from 'react-router';
import { useAuth } from './lib/auth';
import Layout from './components/Layout';
import Login from './pages/Login';
import Home from './pages/Home';
import PhoneHome from './pages/PhoneHome';
import { usePhone } from './lib/usePhone';
import Compose from './pages/Compose';
import DocBox from './pages/DocBox';
import DocView from './pages/DocView';
import DocEdit from './pages/DocEdit';
import Storage from './pages/Storage';
import MyLines from './pages/MyLines';
import MyAccount from './pages/MyAccount';
import AdminUsers from './pages/admin/Users';
import AdminTemplates from './pages/admin/Templates';
import AdminSettings from './pages/admin/Settings';
import AdminLeave from './pages/admin/Leave';
import Register from './pages/Register';
import MyLeave from './pages/MyLeave';
import Calendar from './pages/Calendar';
import Files from './pages/Files';
import AcctDaily from './pages/acct/Daily';
import AcctVouchers from './pages/acct/Vouchers';
import AcctCashbook from './pages/acct/Cashbook';
import AcctLedger from './pages/acct/GeneralLedger';
import AcctSettlement from './pages/acct/Settlement';
import AcctPrint from './pages/acct/Print';
import AcctSetup from './pages/acct/Setup';
import AcctApprove from './pages/acct/Approve';

export default function App() {
  const { session, me, loading } = useAuth();
  if (loading) return <div className="center-msg">불러오는 중…</div>;
  if (!session) return <Login />;
  if (!me) return <div className="center-msg">계정 정보를 불러오는 중…</div>;
  if (!me.is_active) return <div className="center-msg">사용이 중지된 계정입니다. 관리자에게 문의하세요.</div>;

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomeSwitch />} />
        <Route path="compose" element={<Compose />} />
        <Route path="box/:box" element={<DocBox />} />
        <Route path="doc/:id" element={<DocView />} />
        <Route path="doc/:id/edit" element={<DocEdit />} />
        <Route path="my/storage" element={<Storage />} />
        <Route path="my/lines" element={<MyLines />} />
        <Route path="my/account" element={<MyAccount />} />
        <Route path="register" element={<Register />} />
        <Route path="files" element={<Files />} />
        <Route path="leave" element={<MyLeave />} />
        <Route path="calendar" element={<Calendar />} />
        {(me.is_admin || me.can_account) && <>
          <Route path="acct" element={<AcctDaily />} />
          <Route path="acct/vouchers" element={<AcctVouchers />} />
          <Route path="acct/cashbook" element={<AcctCashbook />} />
          <Route path="acct/ledger" element={<AcctLedger />} />
          <Route path="acct/settlement" element={<AcctSettlement />} />
          <Route path="acct/print" element={<AcctPrint />} />
          <Route path="acct/approve" element={<AcctApprove />} />
          <Route path="acct/settings" element={<AcctSetup />} />
        </>}
        {me.is_admin && <>
          <Route path="admin/users" element={<AdminUsers />} />
          <Route path="admin/templates" element={<AdminTemplates />} />
          <Route path="admin/settings" element={<AdminSettings />} />
          <Route path="admin/leave" element={<AdminLeave />} />
        </>}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

/** 스마트폰이면 결재 중심 첫 화면, PC 면 기존 첫 화면 */
function HomeSwitch() { return usePhone() ? <PhoneHome /> : <Home />; }
