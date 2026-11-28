// ============================================================================
// exercises.js - Basis-Uebungskatalog
// Diese Uebungen werden beim allerersten Start in deine Datenbank geladen.
// Danach kannst du alle Uebungen direkt in der App hinzufuegen oder loeschen.
// ============================================================================

const DEFAULT_EXERCISES = [
  // Brust
  { id: "ex_bankdruecken_lh", name: "Bankdrücken (Langhantel)", category: "Brust" },
  { id: "ex_schraegbank_kh", name: "Schrägbankdrücken (Kurzhantel)", category: "Brust" },
  { id: "ex_brustpresse", name: "Brustpresse (Maschine)", category: "Brust" },
  { id: "ex_butterfly", name: "Butterfly / Cable Flys", category: "Brust" },

  // Rücken
  { id: "ex_latzug", name: "Latzug (breit)", category: "Rücken" },
  { id: "ex_klimmzuege", name: "Klimmzüge", category: "Rücken" },
  { id: "ex_rudern_kabel", name: "Rudern sitzend (Kabelzug)", category: "Rücken" },
  { id: "ex_rudern_lh", name: "Langhantelrudern vorgebeugt", category: "Rücken" },
  { id: "ex_rudern_maschine", name: "Rudermaschine (brustgestützt)", category: "Rücken" },

  // Beine
  { id: "ex_kniebeugen", name: "Kniebeugen (Langhantel)", category: "Beine" },
  { id: "ex_beinpresse", name: "Beinpresse 45°", category: "Beine" },
  { id: "ex_beinstrecker", name: "Beinstrecker (Maschine)", category: "Beine" },
  { id: "ex_beinbeuger", name: "Beinbeuger liegend/sitzend", category: "Beine" },
  { id: "ex_rdl", name: "Rumänisches Kreuzheben (RDL)", category: "Beine" },
  { id: "ex_wadenheben", name: "Wadenheben stehend/sitzend", category: "Beine" },

  // Schultern
  { id: "ex_schulterdruecken_kh", name: "Schulterdrücken (Kurzhantel)", category: "Schultern" },
  { id: "ex_schulterpresse", name: "Schulterpresse (Maschine)", category: "Schultern" },
  { id: "ex_seitheben", name: "Seitheben (Kurzhantel / Kabel)", category: "Schultern" },
  { id: "ex_reverse_butterfly", name: "Reverse Butterfly (hintere Schulter)", category: "Schultern" },

  // Arme
  { id: "ex_bizeps_curls", name: "Bizeps-Curls (Kurzhantel / SZ)", category: "Arme" },
  { id: "ex_hammer_curls", name: "Hammer-Curls", category: "Arme" },
  { id: "ex_trizeps_kabel", name: "Trizepsdrücken am Kabelzug", category: "Arme" },
  { id: "ex_french_press", name: "French Press / Stirndrücken", category: "Arme" },

  // Bauch
  { id: "ex_crunches_kabel", name: "Crunches am Kabelzug", category: "Bauch" },
  { id: "ex_beinheben", name: "Beinheben hängend / gestützt", category: "Bauch" }
];
