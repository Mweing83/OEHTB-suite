// Kassensaldo je Kostenstelle – die EINE Logik für Kassabericht, Detailbericht,
// Zählliste und Monatsabschluss:
//   Anfangssaldo einer Periode = Endsaldo der vorherigen (Saldovortrag)
//   Endsaldo = Anfangssaldo + Einnahmen − Ausgaben der Periode
// Der Vortrag ist der Startbestand der Kostenstelle (Stammdaten) plus alle
// Buchungen vor der Periode. Stornierte Buchungen (Altbestand) zählen nicht.
import { prisma } from "./db.js";
import { nettoUndSteuer, positionsText, positionsTyp, saldoWirkung } from "./buchungslogik.js";

type Typ = "eingang" | "ausgang";

// Kassenstand unmittelbar vor dem Stichtag (Belegdatum < Stichtag):
// saldoVor(Monatserster) = Anfangssaldo des Monats,
// saldoVor(Erster des Folgemonats) = Endsaldo des Monats.
export async function saldoVor(kostenstelleId: number, stichtag: Date): Promise<number> {
  const [kostenstelle, summen] = await Promise.all([
    prisma.kostenstelle.findUniqueOrThrow({ where: { id: kostenstelleId }, select: { anfangssaldoCent: true } }),
    prisma.buchung.groupBy({
      by: ["typ"],
      where: { kostenstelleId, storniert: false, belegdatum: { lt: stichtag } },
      _sum: { betragCent: true },
    }),
  ]);
  return summen.reduce((s, g) => s + saldoWirkung(g.typ, g._sum.betragCent ?? 0), kostenstelle.anfangssaldoCent);
}

// Buchung, wie die Berichte sie laden (Steuersatz als Prisma-Decimal oder Zahl).
export interface BerichtsBuchung {
  belegnummer: string;
  belegdatum: Date;
  typ: Typ;
  beschreibung: string | null;
  positionen: {
    betragCent: number;
    steuersatz: unknown;
    text: string | null;
    typ: Typ | null;
    konto: { nummer: string; bezeichnung: string };
  }[];
}

// Eine Zeile des Detailberichts = eine Buchungszeile (wie im Export).
export interface BerichtsZeile {
  belegnummer: string;
  belegdatum: Date;
  beschreibung: string;
  kontoNummer: string;
  kontoBezeichnung: string;
  steuersatz: number;
  steuerCent: number;
  typ: Typ;
  betragCent: number;
  saldoCent: number; // laufender Saldo nach dieser Zeile
}

export interface PeriodenSaldo {
  anfangCent: number;
  einnahmenCent: number;
  ausgabenCent: number;
  steuerCent: number;
  endCent: number;
  zeilen: BerichtsZeile[];
}

// Zahlen einer Periode aus dem Anfangssaldo und ihren Buchungen (in
// Berichtsreihenfolge). Einnahmen und Ausgaben zählen je Buchungszeile mit
// ihrer eigenen Art – wie im Export: „Pfand retour“ auf einer Einkaufsrechnung
// ist eine Einnahme und mindert nicht die Ausgaben.
export function periodenSaldo(anfangCent: number, buchungen: BerichtsBuchung[]): PeriodenSaldo {
  const ergebnis: PeriodenSaldo = { anfangCent, einnahmenCent: 0, ausgabenCent: 0, steuerCent: 0, endCent: anfangCent, zeilen: [] };
  for (const b of buchungen) {
    for (const p of b.positionen) {
      const typ = positionsTyp(p, b.typ);
      const steuersatz = Number(p.steuersatz);
      const { steuerCent } = nettoUndSteuer(p.betragCent, steuersatz);
      if (typ === "eingang") ergebnis.einnahmenCent += p.betragCent;
      else ergebnis.ausgabenCent += p.betragCent;
      ergebnis.steuerCent += steuerCent;
      ergebnis.endCent += saldoWirkung(typ, p.betragCent);
      ergebnis.zeilen.push({
        belegnummer: b.belegnummer,
        belegdatum: b.belegdatum,
        beschreibung: positionsText(p, b.beschreibung),
        kontoNummer: p.konto.nummer,
        kontoBezeichnung: p.konto.bezeichnung,
        steuersatz,
        steuerCent,
        typ,
        betragCent: p.betragCent,
        saldoCent: ergebnis.endCent,
      });
    }
  }
  return ergebnis;
}
