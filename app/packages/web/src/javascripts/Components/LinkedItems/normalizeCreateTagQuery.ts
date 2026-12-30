/**
 * Normalizes a link-autocomplete search query before it is used as a new
 * tag title: surrounding whitespace is trimmed, so a whitespace-only query
 * becomes an empty string and must not create a tag.
 */
export function normalizeCreateTagQuery(searchQuery: string): string {
  return searchQuery.trim()
}
