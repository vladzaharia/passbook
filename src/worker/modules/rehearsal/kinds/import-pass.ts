import type { PracticeKind } from '../types.ts';
import { practiceKind as pass } from './pass.ts';

/** A pass an import made in Test: kept and discarded exactly like a practice pass. */
export const practiceKind: PracticeKind = { ...pass, label: 'Imported pass' };
