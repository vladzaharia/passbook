import type { SeenRead } from './accepted.ts';
import type { AdmissionPreread } from './admission-types.ts';
import type { Candidate } from './repo-lookup.ts';
import type { Found } from './resolve.ts';

/** Additional request-local reads sharing the admission snapshot transaction. */
export interface EvaluationReadPlan {
  stmts: D1PreparedStatement[];
  finish(results: readonly D1Result[]): Promise<void>;
  /** The admission's history and presence, when the claim batch already read them. */
  admission?: AdmissionPreread;
}

export interface EvaluationOptions {
  candidateRead?: {
    candidates: Candidate[] | null;
    live?: 'verified' | 'stale';
    eventAdmissions?: ReadonlyMap<string, AdmissionPreread> | undefined;
  };
  /** Filled with what the door read, for the outcome's `code`. */
  seen?: SeenRead;
  prepareReads?: (found: Found) => Promise<EvaluationReadPlan | undefined>;
  /** False when the request runs a value action: admission, presence and capacity are a check-in's. */
  admits?: (found: Found) => boolean;
  /** OC4: true only when the caller will commit a tap-out of this Found (an act with a concrete check-in action). */
  commitsExit?: (found: Found) => boolean;
}
