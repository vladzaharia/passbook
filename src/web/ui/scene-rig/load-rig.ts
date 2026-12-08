/** Loads the rig chunk (Buddy, props, stylesheet, DOM writer) once; every later call reuses the module. */
export const loadRig = (): Promise<unknown> => import('./rig.ts');
