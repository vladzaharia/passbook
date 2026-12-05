export type LegalDoc = 'terms' | 'privacy';
export type Audience = 'everyone' | 'orgs' | 'staff' | 'holders';

export type LegalBlock =
  | { t: 'p'; text: string }
  | { t: 'ul' | 'ol'; items: string[] }
  | { t: 'table'; head: string[]; rows: string[][] }
  | { t: 'who' };

export interface LegalSection {
  id: string;
  icon: string;
  audiences: Audience[];
  title: string;
  inShort: string;
  body?: LegalBlock[];
  contact?: { icon: string; label: string; value: string }[];
}

/** One published version's text. The file is immutable: a change is a new dated version. */
export interface LegalContent {
  title: string;
  effective: string;
  lede: string;
  short: { icon: string; title: string; text: string }[];
  shortNote: string;
  sections: LegalSection[];
}

export interface LegalVersion {
  /** The version's permanent address segment, YYYY-MM-DD. */
  date: string;
  /** What the page prints: "December 4, 2026". */
  effective: string;
  note: string;
  content: LegalContent;
}

export interface LegalManifest {
  doc: LegalDoc;
  name: string;
  current: string;
  /** Newest first. */
  versions: LegalVersion[];
}
