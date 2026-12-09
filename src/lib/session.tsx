import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, type AppConfig, type User } from "./api";

type Session = {
  user: User | null;
  config: AppConfig | null;
  loading: boolean;
  refresh: () => Promise<User | null>;
  setUser: (u: User | null) => void;
};

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [loading, setLoading] = useState(true);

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
    Promise.all([refresh(), api<AppConfig>("/api/config").then(setConfig).catch(() => {})]).finally(() => setLoading(false));
    const expired = () => setUser(null);
    window.addEventListener("session:expired", expired);
    return () => window.removeEventListener("session:expired", expired);
  }, [refresh]);

  return <Ctx.Provider value={{ user, config, loading, refresh, setUser }}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}
