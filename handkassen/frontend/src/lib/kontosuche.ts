// Kontosuche des Buchungsformulars (ohne React) – per Unit-Test prüfbar.

export interface SuchKonto {
  nummer: string;
  bezeichnung: string;
}

export const kontoText = (k: SuchKonto): string => `${k.nummer} – ${k.bezeichnung}`;

// Konten, die zur Eingabe passen – über die Kontonummer oder die Bezeichnung.
// Beste Treffer zuerst: Nummer beginnt mit der Eingabe, dann Bezeichnung
// beginnt damit, dann ein Wort der Bezeichnung, dann irgendwo enthalten.
// Innerhalb einer Stufe bleibt die Reihenfolge der Liste. Leere Eingabe = alle.
export function kontenSuchen<K extends SuchKonto>(konten: K[], eingabe: string): K[] {
  const q = eingabe.trim().toLowerCase();
  if (!q) return konten;
  const stufe = (k: K): number => {
    const nummer = k.nummer.toLowerCase();
    const name = k.bezeichnung.toLowerCase();
    if (nummer.startsWith(q)) return 0;
    if (name.startsWith(q)) return 1;
    if (name.split(/[^\p{L}\p{N}]+/u).some((wort) => wort.startsWith(q))) return 2;
    // Auch die Anzeige „50250 – Verpflegung Klienten“ als Ganzes trifft.
    if (nummer.includes(q) || name.includes(q) || kontoText(k).toLowerCase().includes(q)) return 3;
    return -1;
  };
  return konten
    .map((k, i) => ({ k, i, s: stufe(k) }))
    .filter((t) => t.s >= 0)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map((t) => t.k);
}
