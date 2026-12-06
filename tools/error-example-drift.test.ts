import { describe, expect, it } from 'vitest';
import { errorExample } from '../src/web/developers/model/error-example.ts';
import { AppError } from '../src/worker/platform/errors-core.ts';
import { toProblem } from '../src/worker/platform/errors-problem.ts';
import { buildErrorCatalog } from './lib/error-catalog.ts';

const ID = '0193c1a2-7e4b-7c10-9a52-3f0d6b8e41aa';

describe('the portal error example', () => {
  it('has the same type, title, status, code and request id as the API body, for every code', () => {
    for (const { code, statuses } of buildErrorCatalog().codes) {
      const status = statuses[0] ?? 500;
      const real = toProblem(new AppError(code, status, 'x'), ID) as unknown as Record<
        string,
        unknown
      >;
      const shown = errorExample({
        code,
        status,
        title: '',
        when: '',
        fix: '',
        retryable: null,
        usedBy: [],
      });
      for (const key of ['type', 'title', 'status', 'code', 'requestId']) {
        expect({ code, key, v: shown[key] }).toEqual({ code, key, v: real[key] });
      }
    }
  });
});
