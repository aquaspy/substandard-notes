import { normalizeCreateTagQuery } from './normalizeCreateTagQuery'

describe('normalizeCreateTagQuery', () => {
  it('trims surrounding whitespace from the query', () => {
    expect(normalizeCreateTagQuery('  work  ')).toBe('work')
  })

  it('trims tabs and newlines', () => {
    expect(normalizeCreateTagQuery('\t\n work \n\t')).toBe('work')
  })

  it('preserves whitespace inside the query', () => {
    expect(normalizeCreateTagQuery('  my  tag  ')).toBe('my  tag')
  })

  it('leaves an already-trimmed query unchanged', () => {
    expect(normalizeCreateTagQuery('work')).toBe('work')
  })

  it('returns an empty string for an empty query', () => {
    expect(normalizeCreateTagQuery('')).toBe('')
  })

  it('returns an empty string for a whitespace-only query', () => {
    expect(normalizeCreateTagQuery('   ')).toBe('')
    expect(normalizeCreateTagQuery('\t\n ')).toBe('')
  })
})
