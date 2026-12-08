"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { api, getToken, setToken, type User } from "./api";

type AuthState = { user: User | null; loading: boolean; signIn: (token: string, user: User) => void; signOut: () => void };
const AuthContext = createContext<AuthState>({ user: null, loading: true, signIn: () => {}, signOut: () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!getToken()) { setLoading(false); return; }
    api<{ user: User }>("/auth/me")
      .then((d) => setUser(d.user))
      .catch(() => setToken(""))
      .finally(() => setLoading(false));
  }, []);

  const signIn = useCallback((token: string, u: User) => { setToken(token); setUser(u); }, []);
  const signOut = useCallback(() => { setToken(""); setUser(null); window.location.href = "/"; }, []);
  return <AuthContext.Provider value={{ user, loading, signIn, signOut }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

// Sends signed-out visitors to the login page.
export function useRequireAuth() {
  const auth = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!auth.loading && !auth.user) router.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
  }, [auth.loading, auth.user, router]);
  return auth;
}
