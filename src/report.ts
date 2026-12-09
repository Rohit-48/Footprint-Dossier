// Shape of a saved search (searches/*.json). Written by server/search.mjs.

export type Confidence = "confirmed" | "probable" | "unverified" | "not-you";
export type Severity = "critical" | "high" | "medium" | "low" | "info";
export type Purpose = "self" | "consent";
export type SearchType = "username" | "email" | "domain";

export type Account = {
  platform: string;
  handle: string;
  url?: string;
  confidence: Confidence;
  evidence: string;
  name?: string;
  created?: string;
  bio?: string;
  location?: string;
  dangling?: boolean;
};

export type Domain = {
  name: string;
  status: "live" | "resolves" | "dead";
  a?: string[];
  mx?: string[];
  ns?: string[];
  httpStatus?: number;
  registrar?: string;
  registrant?: string;
  registered?: string;
  expires?: string;
  title?: string;
  description?: string;
  emails?: string[];
  profiles?: { platform: string; handle: string; url: string }[];
  wayback?: { count: number; first?: string; last?: string };
  from?: string;
};

export type Email = {
  address: string;
  sources: string[];
  commitCount?: number;
  domainLive?: boolean;
  breaches?: { count: number; pastes: number; breaches: { name: string; date?: string; dataClasses?: string }[] };
};

export type Finding = { id: string; severity: Severity; title: string; detail: string; fix: string[] };

export type Report = {
  id: string;
  version: number;
  query: string;
  type: SearchType;
  purpose: Purpose;
  purposeLabel?: string;
  note?: string;
  createdAt: string;
  durationMs: number;
  curated?: boolean;
  subject: {
    label: string;
    name?: string;
    primaryHandle?: string;
    avatar?: string;
    bio?: string;
    company?: string;
    location?: string;
    firstSeen?: string;
    lastActive?: string;
  };
  accounts: Account[];
  domains: Domain[];
  emails: Email[];
  locations: { value: string; where: string }[];
  repos?: {
    total: number;
    forks: number;
    stars: number;
    languages: { name: string; count: number }[];
    byYear: Record<string, number>;
  };
  findings: Finding[];
  timeline: { date: string; label: string; source: string }[];
  graph: {
    nodes: { id: string; label: string; kind: string; warn?: boolean; core?: boolean }[];
    edges: [string, string, "hot" | "warn" | "plain"][];
  };
  sources: { name: string; status: "ok" | "miss" | "error"; ms: number; note?: string }[];
  notChecked: string[];
};

export type SearchSummary = {
  id: string;
  query: string;
  type: SearchType;
  purpose: Purpose;
  createdAt: string;
  label?: string;
  avatar?: string;
  counts: { accounts: number; critical: number };
};
