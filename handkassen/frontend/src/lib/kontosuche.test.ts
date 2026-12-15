import { describe, it, expect } from "vitest";
import { kontenSuchen, kontoText } from "./kontosuche.js";

// Fiktiver Kontenplan (keine echten Daten).
const konten = [
  { nummer: "50100", bezeichnung: "Büromaterial" },
  { nummer: "50250", bezeichnung: "Verpflegung Klienten" },
  { nummer: "50260", bezeichnung: "Verpflegung Personal" },
  { nummer: "60500", bezeichnung: "Ausflüge Klienten" },
  { nummer: "76900", bezeichnung: "Spenden & Trinkgelder" },
];
const nummern = (eingabe: string) => kontenSuchen(konten, eingabe).map((k) => k.nummer);

describe("kontenSuchen", () => {
  it("findet ein Konto über die Kontonummer", () => {
    expect(nummern("50250")).toEqual(["50250"]);
    expect(nummern("502")).toEqual(["50250", "50260"]);
  });

  it("findet ein Konto über die Bezeichnung, Groß-/Kleinschreibung egal", () => {
    expect(nummern("Verpflegung Klienten")).toEqual(["50250"]);
    expect(nummern("verpfl")).toEqual(["50250", "50260"]);
  });

  it("findet auch Wörter mitten in der Bezeichnung und die ganze Anzeige", () => {
    expect(nummern("trinkgeld")).toEqual(["76900"]);
    expect(nummern(kontoText(konten[1]))).toEqual(["50250"]);
  });

  it("reiht Treffer am Anfang vor Treffer mitten im Text", () => {
    // „kl“: kein Konto beginnt damit, zwei haben ein Wort, das so beginnt.
    expect(nummern("kl")).toEqual(["50250", "60500"]);
    // „5“: Nummern mit 5 am Anfang vor der 5 mitten in der Nummer.
    expect(nummern("5")).toEqual(["50100", "50250", "50260", "60500"]);
  });

  it("leere Eingabe zeigt alle Konten, ohne Treffer bleibt die Liste leer", () => {
    expect(nummern("  ")).toHaveLength(konten.length);
    expect(nummern("xyz")).toEqual([]);
  });
});
