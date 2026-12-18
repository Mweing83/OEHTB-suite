import { describe, it, expect } from "vitest";
import { periodenSaldo, type BerichtsBuchung } from "./saldo.js";

// Fiktive Buchungen (keine echten Daten).
const konto = (nummer: string) => ({ nummer, bezeichnung: `Konto ${nummer}` });
const buchung = (
  belegnummer: string,
  typ: "eingang" | "ausgang",
  positionen: [number, number, ("eingang" | "ausgang" | null)?, (string | null)?][],
  beschreibung = "Beleg"
): BerichtsBuchung => ({
  belegnummer,
  belegdatum: new Date(2026, 11, 5),
  typ,
  beschreibung,
  positionen: positionen.map(([betragCent, steuersatz, pTyp = null, text = null]) => ({
    betragCent,
    steuersatz,
    typ: pTyp,
    text,
    konto: konto("50000"),
  })),
});

describe("periodenSaldo", () => {
  it("Endsaldo = Anfangssaldo + Einnahmen − Ausgaben, laufender Saldo je Zeile", () => {
    const r = periodenSaldo(35000, [
      buchung("2026-1000-01", "eingang", [[10000, 0]]),
      buchung("2026-1000-02", "ausgang", [[1250, 10]]),
    ]);
    expect(r).toMatchObject({ anfangCent: 35000, einnahmenCent: 10000, ausgabenCent: 1250, endCent: 43750 });
    expect(r.zeilen.map((z) => z.saldoCent)).toEqual([45000, 43750]);
  });

  it("ohne Buchungen bleibt der Anfangssaldo stehen (Saldovortrag)", () => {
    expect(periodenSaldo(35000, [])).toMatchObject({ anfangCent: 35000, einnahmenCent: 0, ausgabenCent: 0, endCent: 35000 });
  });

  it("mehrere Buchungszeilen: je Zeile eine Berichtszeile mit eigener Art (Hofer: 10 + 20 − 5 Pfand)", () => {
    const r = periodenSaldo(10000, [
      buchung("2026-1000-03", "ausgang", [
        [1000, 10, "ausgang", "Lebensmittel"],
        [2000, 20, "ausgang", "Taschentücher"],
        [500, 0, "eingang", "Pfand retour"],
      ]),
    ]);
    // Pfand retour zählt als Einnahme und mindert nicht die Ausgaben.
    expect(r).toMatchObject({ einnahmenCent: 500, ausgabenCent: 3000, endCent: 7500 });
    expect(r.zeilen.map((z) => [z.belegnummer, z.beschreibung, z.typ, z.saldoCent])).toEqual([
      ["2026-1000-03", "Lebensmittel", "ausgang", 9000],
      ["2026-1000-03", "Taschentücher", "ausgang", 7000],
      ["2026-1000-03", "Pfand retour", "eingang", 7500],
    ]);
  });

  it("Zeile ohne eigenen Text bzw. Typ übernimmt Beschreibung und Typ der Buchung; MwSt je Zeile", () => {
    const r = periodenSaldo(0, [buchung("2026-1000-04", "ausgang", [[1200, 20]], "Büromaterial")]);
    expect(r.zeilen[0]).toMatchObject({ beschreibung: "Büromaterial", typ: "ausgang", steuersatz: 20, steuerCent: 200, saldoCent: -1200 });
    expect(r.steuerCent).toBe(200);
  });
});
