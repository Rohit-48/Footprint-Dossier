// ⌘K / Ctrl+K command palette: jump to pages, search a scoped identifier, sign out.
import { useEffect, useMemo, useState } from "react";
import { Autocomplete, Dialog, Header, Input, Menu, MenuItem, MenuSection, Modal, ModalOverlay, SearchField, useFilter } from "react-aria-components";
import {
  RiArrowRightUpLine,
  RiCommandLine,
  RiDashboardLine,
  RiFileShieldLine,
  RiFingerprintLine,
  RiHome5Line,
  RiLogoutBoxRLine,
  RiSearchLine,
  RiShieldUserLine,
  RiUserSettingsLine,
} from "@remixicon/react";
import type { ComponentType } from "react";
import { api, type ScopeEntry } from "./api";
import { navigate } from "./router";
import { useSession } from "./session";

type Item = { id: string; label: string; hint?: string; icon: ComponentType<{ className?: string }>; run: () => void; section: string };

export function CommandPalette() {
  const { user, setUser } = useSession();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<ScopeEntry[]>([]);
  const { contains } = useFilter({ sensitivity: "base" });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("palette:open", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("palette:open", onOpen);
    };
  }, []);

  useEffect(() => {
    if (open && user?.emailVerified) api<ScopeEntry[]>("/api/scope").then(setScope).catch(() => {});
  }, [open, user]);

  const items = useMemo<Item[]>(() => {
    const go = (href: string) => () => navigate(href);
    const pages: Item[] = user
      ? [
          { id: "console", label: "Console", icon: RiDashboardLine, run: go("/console"), section: "Go to" },
          { id: "identities", label: "Identities", hint: "verify what you own", icon: RiFingerprintLine, run: go("/identities"), section: "Go to" },
          { id: "consents", label: "Consents", hint: "ask someone to agree", icon: RiShieldUserLine, run: go("/consents"), section: "Go to" },
          { id: "account", label: "Account", hint: "plan, billing, data", icon: RiUserSettingsLine, run: go("/account"), section: "Go to" },
        ]
      : [
          { id: "home", label: "Home", icon: RiHome5Line, run: go("/"), section: "Go to" },
          { id: "signin", label: "Sign in", icon: RiArrowRightUpLine, run: go("/signin"), section: "Go to" },
          { id: "signup", label: "Create account", icon: RiArrowRightUpLine, run: go("/signup"), section: "Go to" },
        ];
    const searches: Item[] = scope.map((s) => ({
      id: `scope:${s.kind}:${s.value}`,
      label: s.value,
      hint: s.basis === "self" ? `search · ${s.kind}` : `search · consent from ${s.subject}`,
      icon: RiSearchLine,
      run: () => navigate(`/console?q=${encodeURIComponent(s.value)}`),
      section: "Search",
    }));
    const misc: Item[] = [
      { id: "privacy", label: "Privacy notice", icon: RiFileShieldLine, run: go("/privacy"), section: "More" },
      ...(user
        ? [
            {
              id: "signout",
              label: "Sign out",
              icon: RiLogoutBoxRLine,
              run: async () => {
                await api("/api/auth/logout", { method: "POST" }).catch(() => {});
                setUser(null);
                navigate("/");
              },
              section: "More",
            },
          ]
        : []),
    ];
    return [...pages, ...searches, ...misc];
  }, [user, scope, setUser]);

  const sections = [...new Set(items.map((i) => i.section))];

  return (
    <ModalOverlay isOpen={open} onOpenChange={setOpen} isDismissable className="pl-palette-overlay fixed inset-0 z-[70] flex items-start justify-center bg-background-full/70 px-4 pt-[14vh] backdrop-blur-sm">
      <Modal className="pl-palette pl-panel w-full max-w-lg overflow-hidden rounded-lg shadow-2xl">
        <Dialog aria-label="Command palette" className="outline-none">
          <Autocomplete filter={contains}>
            <SearchField aria-label="Search commands" autoFocus className="flex items-center gap-2 border-b border-separator-border px-4">
              <RiCommandLine className="size-4 text-text-tertiary" aria-hidden />
              <Input placeholder="Type a command or identifier…" className="h-12 w-full bg-transparent text-body-regular text-text-primary outline-none placeholder:text-text-placeholder" />
              <kbd className="pl-mono rounded border border-border-button-default px-1.5 py-0.5 text-[10px] text-text-tertiary">esc</kbd>
            </SearchField>
            <Menu
              className="max-h-[50vh] overflow-y-auto p-1.5 outline-none"
              onAction={(key) => {
                items.find((i) => i.id === key)?.run();
                setOpen(false);
              }}
              renderEmptyState={() => <p className="px-3 py-6 text-center text-body-regular text-text-tertiary">No matches.</p>}
            >
              {sections.map((sec) => (
                <MenuSection key={sec} id={sec}>
                  <Header className="pl-label px-3 pt-2.5 pb-1">{sec}</Header>
                  {items
                    .filter((i) => i.section === sec)
                    .map((i) => (
                      <MenuItem
                        key={i.id}
                        id={i.id}
                        textValue={`${i.label} ${i.hint ?? ""}`}
                        className="flex cursor-default items-center gap-3 rounded-md px-3 py-2 text-body-regular text-text-secondary outline-none data-[focused]:bg-background-tertiary-default data-[focused]:text-text-primary"
                      >
                        <i.icon className="size-4 shrink-0 text-accent-400" />
                        <span className={i.section === "Search" ? "pl-mono truncate text-[12.5px]" : "truncate"}>{i.label}</span>
                        {i.hint && <span className="ms-auto shrink-0 text-caption-1-medium text-text-tertiary">{i.hint}</span>}
                      </MenuItem>
                    ))}
                </MenuSection>
              ))}
            </Menu>
          </Autocomplete>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
