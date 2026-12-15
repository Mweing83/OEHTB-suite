import { formatProzent } from "../lib/geld.js";
import { betragCent, type Position, type Typ } from "../lib/splitbuchung.js";
import { OPTION_NEUTRAL, typFarbe } from "../lib/typfarbe.js";
import KontoFeld from "./KontoFeld.js";

export interface Konto {
  id: number;
  nummer: string;
  bezeichnung: string;
  fixSteuersatz: number | null; // z. B. 0 bei Dotationen; null = frei wählbar
}

export interface Steuersatz {
  id: number;
  prozent: number;
  bezeichnung: string;
}

// Einheitliches Aussehen der Formularfelder; `fehlt` markiert ein offenes Pflichtfeld.
export const feldKlasse = (fehlt: boolean) =>
  `w-full border rounded-sm px-3 py-2 ${fehlt ? "border-amber-400" : ""} disabled:bg-slate-100 disabled:text-slate-600`;

interface Props {
  position: Position;
  index: number; // Überschriften stehen nur über der ersten Zeile
  buchungsTyp: Typ;
  konten: Konto[];
  steuersaetze: Steuersatz[];
  // Fehlende Pflichtfelder erst nach einem Speicherversuch markieren.
  versucht: boolean;
  onAendern: (aenderung: Partial<Position>) => void;
  // Fehlt bei der einzigen Zeile: sie lässt sich nicht entfernen.
  onEntfernen?: () => void;
}

// Eine Buchungszeile: Art (Ausgabe/Einnahme), Konto, Betrag, Steuersatz,
// Beschreibung. Die data-feld-Attribute steuern die Enter-Navigation des
// Buchungsformulars.
export default function PositionsFelder({
  position: p,
  index: i,
  buchungsTyp,
  konten,
  steuersaetze,
  versucht,
  onAendern,
  onEntfernen,
}: Props) {
  const fix = konten.find((k) => k.id === p.kontoId)?.fixSteuersatz;
  const label = (text: string) => i === 0 && <label className="block text-sm font-medium mb-1">{text} *</label>;

  // Konto gewählt: fixer Steuersatz wird übernommen, sonst muss er neu gewählt werden.
  function kontoWaehlen(kontoId: number) {
    onAendern({ kontoId, steuersatz: konten.find((k) => k.id === kontoId)?.fixSteuersatz ?? null });
  }

  // Steuersatz-Auswahl; ein inzwischen inaktiver Satz (Bearbeiten) bleibt sichtbar.
  const saetze = [...steuersaetze];
  if (p.steuersatz != null && !saetze.some((s) => s.prozent === p.steuersatz)) {
    saetze.push({ id: -1, prozent: p.steuersatz, bezeichnung: "" });
  }

  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,5fr)_7rem_6.5rem_minmax(0,4fr)_1.5rem] gap-2 items-end">
      <div>
        {label("Art")}
        <select
          data-feld={`pos-typ-${i}`}
          className={`${feldKlasse(false)} ${typFarbe(p.typ ?? buchungsTyp)}`}
          value={p.typ ?? buchungsTyp}
          onChange={(e) => onAendern({ typ: e.target.value as Typ })}
        >
          <option value="ausgang" className={OPTION_NEUTRAL}>Ausgabe</option>
          <option value="eingang" className={OPTION_NEUTRAL}>Einnahme</option>
        </select>
      </div>
      <div>
        {label("Konto")}
        <KontoFeld
          feld={`pos-konto-${i}`}
          className={feldKlasse(versucht && !p.kontoId)}
          konten={konten}
          kontoId={p.kontoId}
          onWaehlen={kontoWaehlen}
        />
      </div>
      <div>
        {label("Betrag (brutto)")}
        <input
          data-feld={`pos-betrag-${i}`}
          inputMode="decimal"
          className={`${feldKlasse(versucht && betragCent(p.betrag) == null)} text-right`}
          placeholder="0,00"
          value={p.betrag}
          onChange={(e) => onAendern({ betrag: e.target.value })}
        />
      </div>
      <div>
        {label("Steuersatz")}
        <select
          data-feld={`pos-steuer-${i}`}
          className={feldKlasse(versucht && p.steuersatz == null)}
          value={p.steuersatz == null ? "" : String(p.steuersatz)}
          disabled={fix != null}
          title={fix != null ? "Fixer Steuersatz dieses Kontos" : undefined}
          onChange={(e) => onAendern({ steuersatz: e.target.value === "" ? null : Number(e.target.value) })}
        >
          <option value="">wählen…</option>
          {saetze.map((s) => (
            <option key={s.id} value={String(s.prozent)}>{formatProzent(s.prozent)} %</option>
          ))}
        </select>
      </div>
      <div>
        {label("Beschreibung")}
        <input
          data-feld={`pos-text-${i}`}
          className={feldKlasse(versucht && !p.text.trim())}
          placeholder="z. B. Lebensmittel"
          value={p.text}
          onChange={(e) => onAendern({ text: e.target.value })}
        />
      </div>
      <button
        type="button"
        onClick={onEntfernen}
        disabled={!onEntfernen}
        className="text-red-600 disabled:text-slate-300 pb-2"
        title="Position entfernen"
      >
        ✕
      </button>
    </div>
  );
}
