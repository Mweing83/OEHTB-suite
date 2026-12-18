import { Router } from "express";
import { prisma } from "../lib/db.js";
import { buchungenAlsCsv } from "../lib/csv.js";
import { angemeldet, darfKostenstelle } from "../middleware/auth.js";
import { periodenSaldo, saldoVor } from "../lib/saldo.js";
import { datumDe } from "../lib/format.js";
import { jahrMonatAusQuery } from "../lib/periode.js";
import {
  neuesDokumentMitKopf,
  fusszeile,
  eur,
  zeitraumText,
} from "../lib/pdf.js";

export const berichtRouter = Router();

// Ermittelt den Zeitraum aus der Anfrage:
//   entweder ?jahr=2026&monat=5  ODER  ?von=2026-05-01&bis=2026-05-31
// Rückgabe: { von, bis (exklusiv), label }
function zeitraumAusQuery(req: any): { von: Date; bis: Date; label: string } | null {
  // Sind jahr/monat angegeben, müssen sie gültig sein (monat=13 würde sonst
  // still in den Folgemonat rutschen).
  if (req.query.jahr !== undefined || req.query.monat !== undefined) {
    const periode = jahrMonatAusQuery(req.query);
    if (!periode) return null;
    const { jahr, monat } = periode;
    const von = new Date(jahr, monat - 1, 1);
    const bis = new Date(jahr, monat, 1); // erster Tag des Folgemonats (exklusiv)
    return { von, bis, label: zeitraumText(von, bis) };
  }
  const vonStr = req.query.von as string | undefined;
  const bisStr = req.query.bis as string | undefined;
  if (vonStr && bisStr) {
    const von = new Date(vonStr);
    // bis inklusiv gewünscht -> exklusiv = Folgetag
    const bisInkl = new Date(bisStr);
    const bis = new Date(bisInkl.getTime() + 24 * 60 * 60 * 1000);
    if (isNaN(von.getTime()) || isNaN(bisInkl.getTime())) return null;
    return { von, bis, label: zeitraumText(von, bis) };
  }
  return null;
}

// Gemeinsame Vorarbeit: Zugriff prüfen, Kostenstelle + Buchungen laden und den
// Anfangssaldo des Zeitraums (Saldovortrag) ermitteln.
async function ladeDaten(req: any, res: any) {
  const kostenstelleId = Number(req.query.kostenstelle);
  if (!kostenstelleId) {
    res.status(400).json({ fehler: "Parameter 'kostenstelle' erforderlich." });
    return null;
  }
  if (!(await darfKostenstelle(req.benutzer!, kostenstelleId))) {
    res.status(403).json({ fehler: "Kein Zugriff auf diese Kostenstelle." });
    return null;
  }
  const zeitraum = zeitraumAusQuery(req);
  if (!zeitraum) {
    res.status(400).json({ fehler: "Zeitraum erforderlich: entweder jahr+monat oder von+bis." });
    return null;
  }

  const kostenstelle = await prisma.kostenstelle.findUnique({ where: { id: kostenstelleId }, include: { bereich: true, firma: true } });
  if (!kostenstelle) {
    res.status(404).json({ fehler: "Kostenstelle nicht gefunden." });
    return null;
  }

  const buchungen = await prisma.buchung.findMany({
    where: {
      kostenstelleId,
      storniert: false,
      belegdatum: { gte: zeitraum.von, lt: zeitraum.bis },
    },
    include: { positionen: { include: { konto: true }, orderBy: { id: "asc" } } },
    orderBy: [{ belegdatum: "asc" }, { buchungsnummer: "asc" }],
  });

  const anfangCent = await saldoVor(kostenstelleId, zeitraum.von);
  return { kostenstelle, buchungen, zeitraum, saldo: periodenSaldo(anfangCent, buchungen) };
}

// ============================================================
//  1) KASSABERICHT (Einnahmen und Ausgaben, Zusammenfassung)
// ============================================================
berichtRouter.get("/kassabericht", angemeldet, async (req, res) => {
  const daten = await ladeDaten(req, res);
  if (!daten) return;
  const { kostenstelle, buchungen, zeitraum, saldo } = daten;

  const doc = neuesDokumentMitKopf({
    organisation: kostenstelle.firma.name,
    titel: "Kassabericht (Einnahmen und Ausgaben)",
    kostenstelle: kostenstelle.bezeichnung,
    bereich: kostenstelle.bereich.bezeichnung,
    zeitraum: zeitraum.label,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="kassabericht.pdf"`);
  doc.pipe(res);

  doc.fontSize(11).font("Helvetica");

  // Zusammenfassung als einfache Werteliste
  const zeile = (label: string, wert: string, fett = false) => {
    doc.font(fett ? "Helvetica-Bold" : "Helvetica");
    const y = doc.y;
    doc.text(label, 50, y, { width: 300 });
    doc.text(wert, 350, y, { width: doc.page.width - 50 - 350, align: "right" });
    doc.moveDown(0.6);
  };

  zeile("Anfangssaldo (Vortrag aus der Vorperiode)", eur(saldo.anfangCent));
  zeile("Summe Einnahmen", eur(saldo.einnahmenCent));
  zeile("Summe Ausgaben", "- " + eur(saldo.ausgabenCent));

  doc.moveDown(0.2);
  const y = doc.y;
  doc.strokeColor("#BFBFBF").lineWidth(1).moveTo(50, y).lineTo(doc.page.width - 50, y).stroke();
  doc.moveDown(0.6);

  zeile("Endsaldo", eur(saldo.endCent), true);

  doc.moveDown(1);
  doc.fontSize(9).fillColor("#808080").font("Helvetica");
  doc.text(
    "Hinweis: Der Anfangssaldo ist der Endsaldo der Vorperiode (Saldovortrag). " +
      "Endsaldo = Anfangssaldo + Einnahmen - Ausgaben des gewählten Zeitraums " +
      `(${buchungen.length} ${buchungen.length === 1 ? "Beleg" : "Belege"}). Einnahmen und Ausgaben zählen je Buchungszeile.`,
    50,
    doc.y,
    { width: doc.page.width - 100 }
  );

  fusszeile(doc, 1, kostenstelle.firma.name);
  doc.end();
});

// ============================================================
//  2) DETAILBERICHT (alle Buchungszeilen der Kassa, tabellarisch)
// ============================================================
// Querformat, eine Zeile je Buchungszeile (wie im Export): Belege mit mehreren
// Zeilen wiederholen Belegnummer und Datum. Oben der Anfangssaldo, je Zeile
// der laufende Saldo, unten Summen und Endsaldo (= Endsaldo im Kassabericht).
berichtRouter.get("/detailbericht", angemeldet, async (req, res) => {
  const daten = await ladeDaten(req, res);
  if (!daten) return;
  const { kostenstelle, zeitraum, saldo } = daten;

  const doc = neuesDokumentMitKopf({
    organisation: kostenstelle.firma.name,
    titel: "Detailbericht – Buchungen der Kassa",
    kostenstelle: kostenstelle.bezeichnung,
    bereich: kostenstelle.bereich.bezeichnung,
    zeitraum: zeitraum.label,
    quer: true,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="detailbericht.pdf"`);
  doc.pipe(res);

  // Spalten: Titel, Breite, Ausrichtung – zusammen die nutzbare Breite (742 pt).
  const LINKS = 50;
  const ABSTAND = 8; // Luft zwischen zwei linksbündigen Textspalten
  let x = LINKS;
  const spalten = (
    [
      ["Beleg-Nr.", 78, "left"],
      ["Datum", 54, "left"],
      ["Beschreibung", 170, "left"],
      ["Konto", 178, "left"],
      ["Steuersatz", 48, "right"],
      ["MwSt", 46, "right"],
      ["Einnahme", 54, "right"],
      ["Ausgabe", 54, "right"],
      ["Saldo", 60, "right"],
    ] as const
  ).map(([titel, w, align]) => {
    const spalte = { titel, x, w: align === "left" ? w - ABSTAND : w, align };
    x += w;
    return spalte;
  });
  const RECHTS = x;

  let seite = 1;
  const linie = (farbe: string) => {
    doc.strokeColor(farbe).lineWidth(0.5).moveTo(LINKS, doc.y).lineTo(RECHTS, doc.y).stroke();
    doc.y += 3;
  };
  const schrift = (fett: boolean) => doc.fontSize(9).font(fett ? "Helvetica-Bold" : "Helvetica").fillColor("#000000");

  // Eine Tabellenzeile. Die Zeilenhöhe richtet sich nach der höchsten Zelle:
  // ein langer Text bricht in seiner Spalte um, ohne in die nächste Zeile zu laufen.
  function zeile(zellen: string[], fett = false, kopf = false) {
    schrift(fett);
    const hoehe = Math.max(...zellen.map((t, i) => doc.heightOfString(t || " ", { width: spalten[i].w })));
    if (!kopf && doc.y + hoehe > doc.page.height - 60) {
      fusszeile(doc, seite, kostenstelle.firma.name);
      doc.addPage();
      seite++;
      kopfzeile();
      schrift(fett);
    }
    const y = doc.y;
    zellen.forEach((t, i) => doc.text(t, spalten[i].x, y, { width: spalten[i].w, align: spalten[i].align }));
    doc.y = y + hoehe + 3;
  }
  function kopfzeile() {
    zeile(spalten.map((s) => s.titel), true, true);
    linie("#BFBFBF");
  }
  // Zeile mit Beschriftung in der Spalte „Beschreibung“ und Beträgen rechts.
  const summenzeile = (text: string, werte: { steuer?: number; ein?: number; aus?: number; saldo?: number }) =>
    zeile(
      ["", "", text, "", "", ...[werte.steuer, werte.ein, werte.aus, werte.saldo].map((w) => (w == null ? "" : eur(w)))],
      true
    );

  kopfzeile();
  summenzeile("Anfangssaldo (Vortrag)", { saldo: saldo.anfangCent });

  let vorherigerBeleg = "";
  for (const z of saldo.zeilen) {
    // Feine Linie zwischen zwei Belegen; die Zeilen eines Belegs bleiben zusammen.
    if (z.belegnummer !== vorherigerBeleg) linie("#E5E5E5");
    vorherigerBeleg = z.belegnummer;
    zeile([
      z.belegnummer,
      datumDe(z.belegdatum),
      z.beschreibung,
      `${z.kontoNummer} ${z.kontoBezeichnung}`,
      `${String(z.steuersatz).replace(".", ",")} %`,
      eur(z.steuerCent),
      z.typ === "eingang" ? eur(z.betragCent) : "",
      z.typ === "ausgang" ? eur(z.betragCent) : "",
      eur(z.saldoCent),
    ]);
  }

  linie("#BFBFBF");
  summenzeile("Summe", { steuer: saldo.steuerCent, ein: saldo.einnahmenCent, aus: saldo.ausgabenCent });
  summenzeile("Endsaldo", { saldo: saldo.endCent });

  fusszeile(doc, seite, kostenstelle.firma.name);
  doc.end();
});

// ============================================================
//  3) ZÄHLLISTE (Soll/Ist-Abgleich des Kassenbestands)
// ============================================================
berichtRouter.get("/zaehlliste", angemeldet, async (req, res) => {
  const daten = await ladeDaten(req, res);
  if (!daten) return;
  const { kostenstelle, zeitraum, saldo } = daten;

  // Soll-Bestand am Periodenende = Endsaldo (Saldovortrag + Buchungen des Zeitraums)
  const soll = saldo.endCent;

  // Falls für den Monat ein Abschluss mit gezähltem Ist existiert, diesen zeigen
  const jahr = Number(req.query.jahr);
  const monat = Number(req.query.monat);
  let istCent: number | null = null;
  if (jahr && monat) {
    const abschluss = await prisma.abschluss.findUnique({
      where: { kostenstelleId_jahr_monat: { kostenstelleId: kostenstelle.id, jahr, monat } },
    });
    if (abschluss) istCent = abschluss.zaehllisteCent;
  }

  const doc = neuesDokumentMitKopf({
    organisation: kostenstelle.firma.name,
    titel: "Zählliste (Kassenbestand)",
    kostenstelle: kostenstelle.bezeichnung,
    bereich: kostenstelle.bereich.bezeichnung,
    zeitraum: zeitraum.label,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="zaehlliste.pdf"`);
  doc.pipe(res);

  doc.fontSize(11).font("Helvetica");
  const zeile = (label: string, wert: string, fett = false) => {
    doc.font(fett ? "Helvetica-Bold" : "Helvetica");
    const y = doc.y;
    doc.text(label, 50, y, { width: 320 });
    doc.text(wert, 370, y, { width: doc.page.width - 50 - 370, align: "right" });
    doc.moveDown(0.7);
  };

  zeile("Rechnerischer Soll-Bestand", eur(soll), true);
  if (istCent !== null) {
    zeile("Gezählter Ist-Bestand (Zählliste)", eur(istCent));
    const diff = istCent - soll;
    zeile("Differenz (Ist - Soll)", (diff >= 0 ? "" : "- ") + eur(Math.abs(diff)), true);
    if (diff !== 0) {
      doc.moveDown(0.3);
      doc.fontSize(10).fillColor("#B00020").font("Helvetica-Bold");
      doc.text("Achtung: Soll und Ist stimmen nicht überein.", 50, doc.y, { width: doc.page.width - 100 });
      doc.fillColor("#000000");
    }
  } else {
    doc.moveDown(0.5);
    doc.fontSize(10).fillColor("#808080").font("Helvetica");
    doc.text(
      "Für diesen Zeitraum wurde noch kein gezählter Ist-Bestand erfasst. " +
        "Tragen Sie den gezählten Bargeldbestand unten ein und vergleichen Sie ihn mit dem Soll-Bestand.",
      50,
      doc.y,
      { width: doc.page.width - 100 }
    );
    doc.fillColor("#000000");
  }

  // Handschriftliches Zählfeld
  doc.moveDown(2);
  doc.fontSize(11).font("Helvetica-Bold").text("Bargeldzählung vor Ort:");
  doc.moveDown(0.5);
  doc.fontSize(10).font("Helvetica");
  doc.text("Gezählter Bestand: ____________________ €", { continued: false });
  doc.moveDown(1);
  doc.text("Datum: ________________     Unterschrift: ________________________");

  fusszeile(doc, 1, kostenstelle.firma.name);
  doc.end();
});

// ============================================================
//  4) CSV-EXPORT (Buchungen tabellarisch, fuer Excel)
// ============================================================
berichtRouter.get("/csv", angemeldet, async (req, res) => {
  const daten = await ladeDaten(req, res);
  if (!daten) return;
  const { kostenstelle, buchungen, zeitraum } = daten;

  const inhalt = buchungenAlsCsv(buchungen, false);

  // Dateiname aus Kostenstelle + Zeitraum, auf sichere Zeichen reduziert.
  const sicher = (s: string) => s.replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "");
  const dateiname = `buchungen_${sicher(kostenstelle.nummer)}_${sicher(zeitraum.label)}.csv`;

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${dateiname}"`);
  res.send(inhalt);
});
