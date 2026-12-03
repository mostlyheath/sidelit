import { describe, expect, it } from 'vitest';
import { barStack } from '../src/bars';

describe('the bars below the document', () => {
  it('stack in one fixed order with the footer last', () => {
    expect(barStack({ conflict: true, document: true, footer: true })).toEqual(['conflict', 'document', 'footer']);
    expect(barStack({ conflict: false, document: true, footer: true })).toEqual(['document', 'footer']);
    expect(barStack({ conflict: true, document: false, footer: true })).toEqual(['conflict', 'footer']);
  });
  it('is empty when nothing is showing', () => {
    expect(barStack({ conflict: false, document: false, footer: false })).toEqual([]);
  });
});
