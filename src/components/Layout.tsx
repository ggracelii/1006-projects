import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth, useSubject } from '../lib/auth';
import { useStudentGroup, useUnread } from '../lib/queries';

function UnreadCount({ groupId }: { groupId?: string }) {
  const q = useUnread();
  const n = groupId ? (q.data?.get(groupId) ?? 0) : [...(q.data?.values() ?? [])].reduce((a, b) => a + b, 0);
  return n > 0 ? (
    <span className="count" aria-label={`${n} unread`}>
      {n}
    </span>
  ) : null;
}

function StudentNav() {
  const s = useSubject();
  const g = useStudentGroup(s.email);
  return (
    <>
      <NavLink to="/" end>
        Home
      </NavLink>
      <NavLink to="/availability">Availability</NavLink>
      <NavLink to="/submissions">Files</NavLink>
      <NavLink to="/thread">Thread{!s.readOnly && <UnreadCount groupId={g.data?.id} />}</NavLink>
      <NavLink to="/profile">Profile</NavLink>
    </>
  );
}

export function Layout() {
  const { profile, subject, viewAs, signOut } = useAuth();
  const navigate = useNavigate();
  const role = subject?.role;
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="brand">
            ENGI 1006 Hub
          </NavLink>
          <nav className="nav" aria-label="Main">
            {role === 'student' && <StudentNav />}
            {role === 'ta' && (
              <>
                <NavLink to="/" end>
                  My groups
                </NavLink>
                <NavLink to="/windows">Windows</NavLink>
                <NavLink to="/rubric">Rubric</NavLink>
                <NavLink to="/profile">Profile</NavLink>
              </>
            )}
            {role === 'admin' && (
              <>
                <NavLink to="/" end>
                  Dashboard
                </NavLink>
                <NavLink to="/my-groups">My groups</NavLink>
                <NavLink to="/admin/groups">Groups</NavLink>
                <NavLink to="/admin/people">People</NavLink>
                <NavLink to="/rubric">Rubric</NavLink>
                <NavLink to="/admin/windows">Windows</NavLink>
                <NavLink to="/admin/import">Import</NavLink>
                <NavLink to="/profile">Profile</NavLink>
              </>
            )}
          </nav>
          <div className="whoami">
            <span className="name">{subject?.readOnly || subject?.actingAs ? subject.name : profile?.preferred_name || profile?.email}</span>
            {!subject?.readOnly && !subject?.actingAs && (
              <button type="button" className="link" onClick={() => signOut()}>
                Sign out
              </button>
            )}
          </div>
        </div>
      </header>
      <main>
        <Outlet />
      </main>
      {(subject?.readOnly || subject?.actingAs) && (
        <div className="view-as-pill" role="status">
          <span>
            {subject.actingAs ? 'Acting as' : 'Viewing as'} <strong>{subject.name}</strong> · {subject.role}
            {subject.readOnly && ' · read-only (not signed in yet)'}
          </span>
          <button
            type="button"
            className="primary"
            onClick={async () => {
              await viewAs(null);
              navigate('/admin/people');
            }}
          >
            Return to admin
          </button>
        </div>
      )}
    </>
  );
}
