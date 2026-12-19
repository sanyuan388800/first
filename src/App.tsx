import { useEffect, useState } from 'react';
import Dashboard from './Dashboard';
import Login from './Login';
import type { AuthState, AuthUser } from './types';

export default function App() {
  const [auth, setAuth] = useState<AuthState | null>(null);

  useEffect(() => {
    let mounted = true;
    window.reminder
      .authGetState()
      .then((state) => {
        if (mounted) setAuth(state);
      })
      .catch(() => {
        if (mounted) setAuth({ authenticated: false, user: null });
      });
    return () => {
      mounted = false;
    };
  }, []);

  if (!auth) {
    return <main className="app-shell loading">正在确认登录状态…</main>;
  }

  if (!auth.authenticated || !auth.user) {
    return (
      <Login
        onAuthenticated={(user: AuthUser) => setAuth({ authenticated: true, user })}
      />
    );
  }

  return (
    <Dashboard
      user={auth.user}
      onSignedOut={() => setAuth({ authenticated: false, user: null })}
    />
  );
}
