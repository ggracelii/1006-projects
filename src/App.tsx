import { lazy, Suspense, useEffect } from 'react';
import { createBrowserRouter, Navigate, Route, RouterProvider, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './lib/auth';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import { AFTER_LOGIN, Login } from './pages/Login';
import { Privacy } from './pages/Privacy';
import { ProfilePage } from './pages/Profile';
import { StudentAvailability, StudentHome, StudentSubmissions, StudentThread } from './pages/Student';
import { GroupPage, MyGroups } from './pages/Staff';
import { RubricPage } from './pages/Rubric';
// Admin screens and the notebook viewer (markdown + sanitizer) load on demand.
const FilePage = lazy(() => import('./pages/FilePage').then((m) => ({ default: m.FilePage })));
const admin = () => import('./pages/Admin');
const Dashboard = lazy(() => admin().then((m) => ({ default: m.Dashboard })));
const AdminGroups = lazy(() => admin().then((m) => ({ default: m.AdminGroups })));
const AdminPeople = lazy(() => admin().then((m) => ({ default: m.AdminPeople })));
const AdminWindows = lazy(() => admin().then((m) => ({ default: m.AdminWindows })));
const AdminImport = lazy(() => admin().then((m) => ({ default: m.AdminImport })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30000, refetchOnWindowFocus: true, retry: 1 },
  },
});

function Routed() {
  const { loading, session, profile, subject } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const ready = !loading && !!session && !!profile && !!subject && (profile.profile_checked || subject.readOnly);
  // A shared link (e.g. /schedule) survives the Google sign-in round trip, which always returns to "/".
  useEffect(() => {
    if (!ready) return;
    const to = sessionStorage.getItem(AFTER_LOGIN);
    if (to) {
      sessionStorage.removeItem(AFTER_LOGIN);
      navigate(to, { replace: true });
    }
  }, [ready, navigate]);
  // Public: Google's consent screen links here, so it must load without signing in.
  if (pathname === '/privacy') return <Privacy />;
  if (loading) {
    return (
      <div className="center-page">
        <Loading />
      </div>
    );
  }
  if (!session || !profile || !subject) return <Login />;
  if (!profile.profile_checked && !subject.readOnly) return <ProfilePage firstVisit />;

  const role = subject.role;
  return (
    <Suspense
      fallback={
        <main>
          <Loading />
        </main>
      }
    >
      <Routes>
        <Route element={<Layout />}>
          {role === 'student' && (
            <>
              <Route index element={<StudentHome />} />
              <Route path="availability" element={<StudentAvailability />} />
              <Route path="schedule" element={<Navigate to="/availability" replace />} />
              <Route path="submissions" element={<StudentSubmissions />} />
              <Route path="thread" element={<StudentThread />} />
            </>
          )}
          {role === 'ta' && (
            <>
              <Route index element={<MyGroups />} />
              <Route path="windows" element={<AdminWindows />} />
            </>
          )}
          {role === 'admin' && (
            <>
              <Route index element={<Dashboard />} />
              <Route path="my-groups" element={<MyGroups />} />
              <Route path="admin/groups" element={<AdminGroups />} />
              <Route path="admin/people" element={<AdminPeople />} />
              <Route path="admin/windows" element={<AdminWindows />} />
              <Route path="admin/import" element={<AdminImport />} />
            </>
          )}
          {role !== 'student' && (
            <>
              <Route path="groups/:groupId/*" element={<GroupPage />} />
              <Route path="rubric" element={<RubricPage />} />
            </>
          )}
          <Route path="profile" element={<ProfilePage />} />
          <Route path="file/:id" element={<FilePage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

const router = createBrowserRouter([{ path: '*', element: <AuthProvider><Routed /></AuthProvider> }]);

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
