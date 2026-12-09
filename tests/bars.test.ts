import { describe, expect, it } from 'vitest';
import { barStack } from '../src/bars';

describe('the bars below the document', () => {
  it('stack in one fixed order with the footer last', () => {
    expect(barStack({ conflict: true, review: true, document: true, footer: true })).toEqual(['conflict', 'review', 'document', 'footer']);
    expect(barStack({ conflict: false, review: false, document: true, footer: true })).toEqual(['document', 'footer']);
    expect(barStack({ conflict: true, review: false, document: false, footer: true })).toEqual(['conflict', 'footer']);
    expect(barStack({ conflict: false, review: true, document: false, footer: true })).toEqual(['review', 'footer']);
  });
  it('is empty when nothing is showing', () => {
    expect(barStack({ conflict: false, review: false, document: false, footer: false })).toEqual([]);
  });
});
