export interface OpenAlexAuthor {
  readonly displayName: string;
  readonly lastName: string;
}

export interface OpenAlexWork {
  readonly id: string;
  readonly title: string;
  readonly authors: readonly OpenAlexAuthor[];
  readonly year: number | null;
  readonly venue: string | null;
  readonly citedByCount: number;
  readonly url: string;
  readonly doi: string | null;
  readonly abstract: string;
  readonly isArxiv?: boolean;
  /** Short author-year key before disambiguation, e.g. "Smith et al., 2023" */
  readonly baseCitationKey: string;
  /** Disambiguated citation key used in inline text, e.g. "Smith et al., 2023a" */
  readonly citationKey: string;
}

export interface OpenAlexSearchResult {
  readonly query: string;
  readonly works: readonly OpenAlexWork[];
  readonly rateLimited: boolean;
  readonly error?: string;
}

export interface OpenAlexKeyTestResult {
  readonly ok: boolean;
  readonly status: number;
  readonly message: string;
  readonly rateLimitRemaining?: string | null;
  readonly rateLimitLimit?: string | null;
}
