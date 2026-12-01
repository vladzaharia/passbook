import type { ReaderErrorCode } from '../../../../shared/contracts/reader-bridge.ts';

/** A card-session failure with a design 3.4 code. A card that leaves before it is identified is `CARD_LOST`. */
export class ReaderError extends Error {
  readonly code: ReaderErrorCode;
  constructor(code: ReaderErrorCode) {
    super(code);
    this.code = code;
    this.name = 'ReaderError';
  }
}
