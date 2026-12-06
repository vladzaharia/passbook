import { setAtRestForTests } from '../../src/worker/modules/passes/scan-code-at-rest.ts';

/** Sets the scan-code switches for one test; call it with no argument in `afterEach` to restore them. */
export const setAtRest = setAtRestForTests;
