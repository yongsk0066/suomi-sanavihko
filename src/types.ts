// ── Shared Domain Types ──────────────────────────────────

/** Raw word input before enrichment — from CSV/JSON parsing */
export interface RawWord {
  fi: string;
  en?: string;
  ko?: string;
  ko_pron?: string;
  pos?: string;
  example?: string;
  tags?: string[];
  lesson?: string;
  notes?: string;
}

/** Word ready for DB import — after enrichment + metadata attachment */
export interface WordInput {
  fi: string;
  pos?: string;
  en?: string;
  ko?: string;
  ko_pron?: string;
  example?: string;
  tags?: string[];
  lesson?: string;
  notes?: string;
  added?: string;
}

/** Article collected from any source, ready for DB storage */
export interface CollectedArticle {
  page: number;
  subpage: number;
  category: string;
  title: string;
  body: string;
  source: string;
}
