import { describe, expect, it, vi } from 'vitest';
vi.mock('../../firebase', () => ({ db: {} }));
import { splitForSharing } from '../shareLink';
import { recipe } from './helpers';

describe('splitForSharing', () => {
  it('keeps every recipe in order, at most 100 in one part', () => {
    const all = Array.from({ length: 634 }, (_, i) => recipe(`r${i}`));
    const parts = splitForSharing(all);
    expect(parts.map(p => p.length)).toEqual([100, 100, 100, 100, 100, 100, 34]);
    expect(parts.flat()).toEqual(all);
  });

  it('starts a new part before a document gets too large', () => {
    const big = Array.from({ length: 5 }, (_, i) => recipe(`b${i}`, [], { description: 'x'.repeat(120_000) }));
    expect(splitForSharing(big).map(p => p.length)).toEqual([2, 2, 1]);
  });
});
