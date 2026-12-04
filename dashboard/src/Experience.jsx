import { lazy, Suspense, useEffect, useState } from 'react';
import LandingPage from './landing/LandingPage.jsx';

const Dashboard = lazy(() => import('./App.jsx'));
const AdminAccess = lazy(() => import('./landing/AdminAccess.jsx'));
const ClientExperience = lazy(() => import('./client/ClientExperience.jsx'));
const pages = { '/dashboard': 'overview', '/client': 'client-login', '/client-login': 'client-login', '/client-dashboard': 'client-dashboard', '/clients': 'clients', '/wallet': 'wallet', '/system': 'system', '/tracking': 'tracking', '/telemetry': 'telemetry', '/alerts': 'alerts', '/admin-login': 'admin-login' };
const currentPage = () => pages[window.location.hash.slice(1)] || null;

export default function Experience() {
  const [page, setPage] = useState(currentPage);
  useEffect(() => {
    const navigate = () => setPage(currentPage());
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  useEffect(() => {
    document.title = page === 'client-login' ? 'De-Insure | Client login' : page === 'client-dashboard' ? 'De-Insure | Client dashboard' : page === 'admin-login' ? 'De-Insure | Admin login' : page ? 'De-Insure | Monitoring workspace' : 'De-Insure | Confidence at every degree';
    const anchor = window.location.hash.slice(1);
    if (page || !anchor || anchor === 'home') window.scrollTo({ top: 0, behavior: 'instant' });
    else document.getElementById(anchor)?.scrollIntoView({ behavior: 'instant' });
  }, [page]);
  if (!page) return <LandingPage />;
  return <Suspense fallback={<div className="di-loading" role="status"><span className="di-loading-mark" /><h1>Opening your workspace</h1><p>Preparing monitoring, policy and wallet tools.</p><a href="#home">Return to De-Insure</a></div>}>
    {page === 'client-login' || page === 'client-dashboard' ? <ClientExperience key={page} loginPage={page === 'client-login'} /> : <AdminAccess key={page} page={page} navigate={route => { window.location.hash = route; }}>{({ logout, busy }) => <Dashboard key={page} initialPage={page} onHome={() => { window.location.hash = 'home'; }} onAdminLogout={logout} adminBusy={busy} />}</AdminAccess>}
  </Suspense>;
}
