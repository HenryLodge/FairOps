import { auth0 } from '@/lib/auth0';
import { getProfileByAuth0Sub } from '@/lib/profile';
import { rolesFromSession } from '@/lib/roles';
import { redirect } from 'next/navigation';
import { SetupForm } from '@/components/setup/SetupForm';

export default async function SetupPage() {
  const session = await auth0.getSession();
  if (!session?.user) {
    redirect('/auth/login');
  }

  const user = session.user;
  const tokenRoles = rolesFromSession(user);

  if (tokenRoles.includes('organizer')) redirect('/dashboard');
  if (tokenRoles.includes('vendor')) redirect('/vendor');

  const profile = await getProfileByAuth0Sub(user.sub);
  if (profile?.role === 'organizer') redirect('/dashboard');
  if (profile?.role === 'vendor') redirect('/vendor');

  return (
    <div className="app-container">
      <div className="main-card-wrapper">
        <h1 className="main-title">Account setup</h1>
        <p className="action-text" style={{ marginTop: 0 }}>
          Choose your role and add a few details to get started.
        </p>
        <SetupForm />
      </div>
    </div>
  );
}
