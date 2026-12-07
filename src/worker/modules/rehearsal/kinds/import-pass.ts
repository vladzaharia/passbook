import { practiceKind as pass } from './pass.ts';
import type { PracticeKind } from '../types.ts';

/** A pass an import made in Test: kept and discarded exactly like a practice pass. */
export const practiceKind: PracticeKind = { ...pass, label: 'Imported pass' };
