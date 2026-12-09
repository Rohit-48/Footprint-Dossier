import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, type AppConfig, type User } from "./api";
import { auth, hasAuth, initAuth } from "./neonAuth";

type Session = {
  user: User | null;
  config: AppConfig | null;
  loading: boolean;
  /** Neon Auth isn't configured on the server: sign-in pages show a notice instead of a form. */
  authUnavailable: boolean;
  refresh: () => Promise<User | null>;
  setUser: (u: User | null) => void;
};

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [authUnavailable, setAuthUnavailable] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const { user } = await api<{ user: User }>("/api/me");
      setUser(user);
      return user;
    } catch {
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const cfg = await api<AppConfig>("/api/config");
        setConfig(cfg);
        const client = initAuth(cfg.neonAuth.url);
        if (!client) {
          setAuthUnavailable(true);
          return;
        }
        // Also completes Google/GitHub sign-in: the SDK reads the verifier Neon put in the URL.
        const { data } = await client.getSession().catch(() => ({ data: null }));
        if (data?.session) await refresh();
      } catch {
        // /api/config unreachable: pages show their own errors.
      } finally {
        setLoading(false);
      }
    })();
    const expired = () => setUser(null);
    window.addEventListener("session:expired", expired);
    return () => window.removeEventListener("session:expired", expired);
  }, [refresh]);

  return <Ctx.Provider value={{ user, config, loading, authUnavailable, refresh, setUser }}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}

/** Signs out of Neon Auth on this device. */
export async function signOut() {
  if (hasAuth()) await auth().signOut().catch(() => {});
}
