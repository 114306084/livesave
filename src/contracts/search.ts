const maxTerms = 8;

/** Builds one LIKE pattern per term. Mirrors card_search_text() in the database. */
export function searchPatterns(keyword: string) {
  const terms = keyword.normalize("NFKC").replaceAll("臺", "台").split(/\s+/u).filter(Boolean);
  return [...new Set(terms)].slice(0, maxTerms).map((term) => `%${term.replace(/[\\%_]/g, "\\$&")}%`);
}
