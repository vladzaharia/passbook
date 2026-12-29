// 0.11 exposes its declarations via "types" but omits them from its package export map.
declare module 'tesseract-wasm' {
  type Library = typeof import('../../../../../node_modules/tesseract-wasm/dist/index');
  export const createOCREngine: Library['createOCREngine'];
  export const supportsFastBuild: Library['supportsFastBuild'];
}
