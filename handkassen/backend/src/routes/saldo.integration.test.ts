import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "../lib/db.js";
import { saldoVor } from "../lib/saldo.js";
import { resetDb, seedBasis, alsAgent, buchungEingabe, type Basis, type Agent } from "../test/helfer.js";

const run = process.env.TEST_DATABASE_URL ? describe : describe.skip;

// Rückmeldung aus der Testphase 2026-12: Der Kassensaldo wird je Kostenstelle
// von Periode zu Periode fortgeschrieben (Anfangssaldo = Endsaldo der
// Vorperiode) – überall nach derselben Logik.
run("Kassensaldo mit Saldovortrag (Integration)", () => {
  let basis: Basis;
  let erfasser: Agent;

  beforeEach(async () => {
    await resetDb();
    basis = await seedBasis();
    erfasser = await alsAgent("erfasser");
    // Startbestand der Kassa: 350,00 €
    await prisma.kostenstelle.update({ where: { id: basis.ksA }, data: { anfangssaldoCent: 35000, saldoCent: 35000 } });
    // November und Dezember 2026 ausdrücklich entsperren, damit die Tests nicht
    // von der Systemuhr abhängen (Frist-Regel der Monatssperre).
    await prisma.monatsSperre.createMany({
      data: [11, 12].map((monat) => ({ kostenstelleId: basis.ksA, jahr: 2026, monat, gesperrt: false })),
    });
  });

  async function buchen(belegdatum: string, typ: "eingang" | "ausgang", betragCent: number, positionen?: object[]) {
    const r = await erfasser.post("/api/buchungen").send(
      buchungEingabe(basis.ksA, basis.kontoId, {
        belegdatum,
        typ,
        betragCent,
        positionen: positionen ?? [{ betragCent, steuersatz: 0, kontoId: basis.kontoId }],
      })
    );
    expect(r.status).toBe(201);
    return r.body as { id: number };
  }
  const kassenstand = async () => (await prisma.kostenstelle.findUniqueOrThrow({ where: { id: basis.ksA } })).saldoCent;
  const monatserster = (jahr: number, monat: number) => new Date(jahr, monat - 1, 1);

  it("Anfangssaldo eines Monats = Endsaldo des Vormonats; Buchungsmaske = Endsaldo", async () => {
    await buchen("2026-11-10", "eingang", 10000);
    await buchen("2026-11-20", "ausgang", 2500);
    await buchen("2026-12-05", "ausgang", 1000);
    // Hofer: 10 + 20 Ausgabe − 5 Pfand retour = 25 bezahlt
    await buchen("2026-12-06", "ausgang", 2500, [
      { betragCent: 1000, steuersatz: 10, kontoId: basis.kontoId, text: "Lebensmittel", typ: "ausgang" },
      { betragCent: 2000, steuersatz: 20, kontoId: basis.kontoId, text: "Taschentücher", typ: "ausgang" },
      { betragCent: 500, steuersatz: 0, kontoId: basis.kontoId, text: "Pfand retour", typ: "eingang" },
    ]);

    expect(await saldoVor(basis.ksA, monatserster(2026, 11))).toBe(35000); // Startbestand
    expect(await saldoVor(basis.ksA, monatserster(2026, 12))).toBe(42500); // Endsaldo November
    expect(await saldoVor(basis.ksA, monatserster(2027, 1))).toBe(39000); // Endsaldo Dezember
    // Kassenstand der Buchungsmaske = Endsaldo der letzten Periode.
    expect(await kassenstand()).toBe(39000);
  });

  it("bleibt nach Bearbeiten und Löschen gleich dem Kassenstand der Buchungsmaske", async () => {
    const b1 = await buchen("2026-11-10", "ausgang", 1000);
    const b2 = await buchen("2026-12-05", "ausgang", 2000);
    const aendern = await erfasser.put(`/api/buchungen/${b1.id}`).send(
      buchungEingabe(basis.ksA, basis.kontoId, {
        belegdatum: "2026-11-10",
        betragCent: 1500,
        positionen: [{ betragCent: 1500, steuersatz: 0, kontoId: basis.kontoId }],
      })
    );
    expect(aendern.status).toBe(200);
    expect(await saldoVor(basis.ksA, monatserster(2026, 12))).toBe(33500);
    expect((await erfasser.delete(`/api/buchungen/${b2.id}`)).status).toBe(200);
    expect(await saldoVor(basis.ksA, monatserster(2027, 1))).toBe(33500);
    expect(await kassenstand()).toBe(33500);
  });

  it("Monatsabschluss: Soll = Endsaldo des Monats inklusive Vortrag", async () => {
    await buchen("2026-11-10", "eingang", 10000);
    await buchen("2026-12-05", "ausgang", 1000);
    const r = await erfasser
      .post("/api/abschluss/einreichen")
      .send({ kostenstelleId: basis.ksA, jahr: 2026, monat: 12, zaehllisteCent: 44000 });
    expect(r.status).toBe(200);
    expect(r.body.sollCent).toBe(44000); // 350 + 100 − 10
    expect(r.body.differenzCent).toBe(0);
  });

  it("Kassabericht, Detailbericht und Zählliste werden als PDF erstellt", async () => {
    await buchen("2026-11-10", "eingang", 10000);
    await buchen("2026-12-05", "ausgang", 1000);
    for (const bericht of ["kassabericht", "detailbericht", "zaehlliste"]) {
      const r = await erfasser.get(`/api/berichte/${bericht}?kostenstelle=${basis.ksA}&jahr=2026&monat=12`);
      expect(r.status).toBe(200);
      expect(r.headers["content-type"]).toContain("application/pdf");
    }
  });
});
