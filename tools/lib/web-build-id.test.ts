import { describe, expect, it } from 'vitest';
import { webBuildId } from './web-build-id.ts';

const files = ['assets/main-a1.js', 'assets/react-b2.js', 'assets/app-c3.css', 'index.html'];

describe('webBuildId', () => {
  it('is 12 hex characters and stable for the same files in any order', () => {
    const id = webBuildId(files);
    expect(id).toMatch(/^[0-9a-f]{12}$/);
    expect(webBuildId([...files].reverse())).toBe(id);
  });

  it('changes with any emitted file and ignores HTML entries', () => {
    const id = webBuildId(files);
    expect(webBuildId(files.map((f) => f.replace('main-a1', 'main-a2')))).not.toBe(id);
    expect(webBuildId([...files, 'assets/extra-d4.js'])).not.toBe(id);
    expect(webBuildId([...files, 'scan.html'])).toBe(id);
  });
});
