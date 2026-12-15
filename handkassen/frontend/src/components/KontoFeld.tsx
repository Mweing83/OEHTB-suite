import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { kontenSuchen, kontoText } from "../lib/kontosuche.js";

interface Konto {
  id: number;
  nummer: string;
  bezeichnung: string;
}

interface Props {
  konten: Konto[];
  kontoId: number; // 0 = noch keines gewählt
  onWaehlen: (kontoId: number) => void;
  className: string;
  // Name des Feldes für die Enter-Navigation des Buchungsformulars.
  feld: string;
}

// Konto-Eingabe: Das Konto wird durch Tippen der Kontonummer oder der
// Bezeichnung gefunden; Enter (oder Tab) übernimmt den markierten Treffer. Die
// Trefferliste erscheint beim Tippen, mit Pfeil ab oder per Klick ins Feld.
export default function KontoFeld({ konten, kontoId, onWaehlen, className, feld }: Props) {
  // null = es wird nicht getippt, das Feld zeigt das gewählte Konto.
  const [eingabe, setEingabe] = useState<string | null>(null);
  const [offen, setOffen] = useState(false);
  const [markiert, setMarkiert] = useState(0);
  const liste = useRef<HTMLUListElement>(null);
  const listenId = useId();

  const gewaehlt = konten.find((k) => k.id === kontoId);
  const treffer = kontenSuchen(konten, eingabe ?? "");

  // Markierten Treffer in den sichtbaren Bereich der Liste holen.
  useEffect(() => {
    if (offen) liste.current?.children[markiert]?.scrollIntoView({ block: "nearest" });
  }, [offen, markiert]);

  function schliessen() {
    setEingabe(null);
    setOffen(false);
  }
  function waehlen(k: Konto) {
    if (k.id !== kontoId) onWaehlen(k.id);
    schliessen();
  }
  // Liste mit allen Konten zeigen, das gewählte markiert. Ohne gewähltes Konto
  // ist nichts markiert (-1), damit Enter nicht versehentlich das erste nimmt.
  function alleZeigen() {
    setOffen(true);
    setMarkiert(gewaehlt ? konten.indexOf(gewaehlt) : -1);
  }

  function beiTaste(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!offen) return alleZeigen();
      const schritt = e.key === "ArrowDown" ? 1 : -1;
      setMarkiert((m) => Math.min(Math.max(m + schritt, 0), treffer.length - 1));
    } else if (e.key === "Escape" && (offen || eingabe != null)) {
      schliessen();
    } else if (e.key === "Enter" || (e.key === "Tab" && eingabe?.trim())) {
      const ziel = offen ? treffer[markiert] : undefined;
      if (ziel) {
        waehlen(ziel); // Enter läuft weiter zum Formular: nächstes Feld.
      } else if (e.key === "Enter" && eingabe?.trim()) {
        // Kein passendes Konto: im Feld bleiben, statt ohne Konto weiterzugehen.
        e.preventDefault();
        e.stopPropagation();
      }
    }
  }

  // Feld verlassen, ohne zu übernehmen (z. B. Klick woandershin): ein
  // eindeutiger Treffer gilt, sonst bleibt das bisherige Konto.
  function beiVerlassen() {
    if (eingabe?.trim() && treffer.length === 1) waehlen(treffer[0]);
    else schliessen();
  }

  const keinTreffer = !!eingabe?.trim() && treffer.length === 0;

  return (
    <div className="relative">
      <input
        data-feld={feld}
        role="combobox"
        aria-expanded={offen}
        aria-controls={listenId}
        aria-autocomplete="list"
        aria-activedescendant={offen && treffer[markiert] ? `${listenId}-${treffer[markiert].id}` : undefined}
        autoComplete="off"
        className={`${className} ${keinTreffer ? "border-red-500" : ""}`}
        placeholder="Nummer oder Bezeichnung"
        title={gewaehlt && eingabe == null ? kontoText(gewaehlt) : undefined}
        value={eingabe ?? (gewaehlt ? kontoText(gewaehlt) : "")}
        onChange={(e) => {
          setEingabe(e.target.value);
          setOffen(true);
          setMarkiert(0);
          // Feld geleert = kein Konto gewählt.
          if (!e.target.value.trim() && kontoId) onWaehlen(0);
        }}
        onFocus={(e) => e.target.select()}
        onClick={() => !offen && alleZeigen()}
        onKeyDown={beiTaste}
        onBlur={beiVerlassen}
      />
      {offen && (
        <ul
          ref={liste}
          id={listenId}
          role="listbox"
          className="absolute z-20 left-0 mt-1 min-w-full w-max max-w-md max-h-64 overflow-auto bg-white border rounded-sm shadow-lg text-sm"
          // Klick in die Liste (auch auf den Rollbalken) lässt den Fokus im Feld.
          onMouseDown={(e) => e.preventDefault()}
        >
          {treffer.map((k, i) => (
            <li
              key={k.id}
              id={`${listenId}-${k.id}`}
              role="option"
              aria-selected={i === markiert}
              onMouseDown={() => waehlen(k)}
              onMouseEnter={() => setMarkiert(i)}
              className={`px-3 py-1.5 cursor-pointer whitespace-nowrap ${i === markiert ? "bg-marke-700 text-white" : ""}`}
            >
              {kontoText(k)}
            </li>
          ))}
          {treffer.length === 0 && <li className="px-3 py-1.5 text-slate-500">Kein passendes Konto</li>}
        </ul>
      )}
    </div>
  );
}
