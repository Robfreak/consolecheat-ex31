# Speedrun-Split-Timer · consolecheat-ex31

Splits für deinen Speedrun im Browser: per Taste oder Controller, mit Bestzeit-Vergleich je Abschnitt, Golds, Summe der Besten, Echtzeit (RTA) und optional Spielzeit (IGT), OBS-Overlay und LiveSplit-Import. Teil der consolecheat-Werkzeuge. Inoffiziell, nicht von Sony.

**Live:** https://robfreak.github.io/consolecheat-ex31/ (nachdem GitHub Pages eingeschaltet ist, siehe unten)

## Zeitbasis

- Gemessen wird mit `performance.now()`. Jede Zeit wird aus dem Startpunkt abgeleitet (`jetzt − Start`), nie pro Frame aufsummiert.
- `requestAnimationFrame` aktualisiert nur die Anzeige. Splits nehmen die Zeit im Moment des Tastendrucks; im Hintergrund-Tab läuft die Zeit weiter, gedrosselte Frames ändern nichts.
- Der Start wird zusätzlich als `Date.now()` gespeichert. Nach einem Neuladen (oder in einem zweiten Tab / dem Overlay) wird der Ursprung daraus neu berechnet; ein laufender Lauf geht weiter.

## RTA und IGT

- RTA läuft immer.
- IGT (Spielzeit ohne Ladezeiten) ist optional (Einstellungen) und lässt sich mit der Pause-Taste anhalten. Beide werden je Split gespeichert und getrennt verglichen (Auswahl „Vergleichen mit“). Bestzeit und Golds gibt es für RTA und IGT getrennt.

## Splits, Bestzeit, Golds

- Gespeichert werden kumulative Zeiten je Split; Segmentzeiten werden daraus abgeleitet.
- Vergleich je Split mit der Bestzeit: grün = vorne, rot = hinten, gold = neues Bestsegment. Läuft der aktuelle Abschnitt schon länger als der PB-Split, zeigt die Zeile das Live-Minus.
- **Summe der Besten** = Summe aller Golds (nur wenn jeder Abschnitt ein Gold hat).
- Bestzeit und Golds werden beim Zurücksetzen übernommen: Ein **beendeter** Lauf schreibt Golds und, wenn schneller, die Bestzeit. Ein **abgebrochener** Lauf schreibt nur Golds, nie die Bestzeit.
- **Überspringen:** Der Split bekommt keine Zeit, der Abschnitt wird mit dem nächsten zusammengefasst (Markierung „*“). Zusammengefasste Segmente zählen weder als Gold noch für den Vergleich. Der letzte Abschnitt kann nicht übersprungen werden.
- **Rückgängig:** stellt den Zustand vor dem letzten Split/Überspringen exakt wieder her, auch nach dem letzten Split (der Lauf läuft dann weiter).

## Tasten und Controller

| Aktion | Taste | Controller |
| --- | --- | --- |
| Split / Start | Leertaste | × (0) |
| Rückgängig | U | □ (2) |
| Überspringen | S | △ (3) |
| Zurücksetzen | R | Share (8) |
| IGT-Pause | P | ○ (1) |

- Alles frei belegbar (KeyboardEvent.code, Standard-Gamepad-Index). Doppelte Belegungen werden abgelehnt. Tab, Enter, Esc und Modifikatoren sind reserviert.
- Entprellung: dieselbe Aktion zählt innerhalb von **300 ms** nur einmal.
- Zurücksetzen während eines Laufs: Taste/Controller **zweimal innerhalb von 3 s**, der Knopf öffnet eine Rückfrage. Ein beendeter Lauf wird sofort zurückgesetzt (und gespeichert).
- In Textfeldern und Auswahllisten lösen Tasten nichts aus, auf einem fokussierten Knopf lösen Leertaste/Enter den Knopf aus. Mit Strg/Cmd/Alt und bei Tastenwiederholung passiert nichts.
- Controller: `pollPads`, gleiches Muster wie `pollPad` in consolecheat-ex15. Der erste Abruf eines Controllers (beim Laden, nach Reconnect oder bei einem anderen Controller im Slot) löst nichts aus.

## Split-Editor

Spiel, Kategorie, Abschnittsnamen; Abschnitte hinzufügen, entfernen und verschieben (1–100). Nur ohne laufenden Lauf. Hinzufügen/Entfernen/Verschieben löscht die Bestzeit (passt nicht mehr), Golds bleiben beim Abschnitt.

## Export und Import

Eigenes JSON:

```json
{
  "format": "consolecheat-splits",
  "version": 1,
  "game": "Spiel",
  "category": "Any%",
  "attempts": 12,
  "completed": 3,
  "segments": [{ "name": "Level 1", "pb": 61230, "pbIgt": null, "gold": 59800, "goldIgt": null }]
}
```

Zeiten in Millisekunden (kumulativ für `pb`, Segment für `gold`), `null` = keine Zeit. Geprüft werden Größe (1 MB), JSON, Format, Version, 1–100 Abschnitte, Namen, Zeiten (0–100 h) und aufsteigende PB-Splits. Vor dem Übernehmen gibt es eine Vorschau; Fehler werden angezeigt, nichts stürzt ab.

**LiveSplit (.lss)** wird lokal per `DOMParser` gelesen (bis 5 MB, ohne DTD): GameName, CategoryName, AttemptCount, Segmente mit Name, „Personal Best“-Split (RealTime/GameTime) und BestSegmentTime.

## OBS-Overlay

`?overlay=1&bg=green` (Chroma-Grün), `bg=transparent` oder `bg=dark`. Nur Anzeige, große Schrift, keine Bedienelemente. Das Overlay liest denselben Schlüssel und folgt dem Haupt-Tab über das `storage`-Ereignis. Tasten wirken auch im Overlay, wenn es den Fokus hat; Controller nur mit `&pad=1` (damit nicht zwei Fenster denselben Tastendruck zählen).

## Speicher

Eigener Schlüssel `consolecheat-splits-v1`: `{ schema: "consolecheat-splits", version: 1, layout, settings: { igt, compare, bindings }, run }`. Unlesbare Daten oder eine andere Version fallen auf die Standard-Splits zurück (mit Hinweis). Der Löschknopf unter Datenschutz entfernt nur diesen Schlüssel.

## Offline

Keine Anfragen an Dritte: Schriften kommen per `@fontsource` (nur woff2) vom selben Host. `scripts/check-dist.mjs` prüft den Build.

## Entwickeln

```
npm ci
npm test        # node --experimental-strip-types --test src/splits/*.test.ts
npm run build   # tsc, vite build, check-dist
npm run preview # http://localhost:4320/consolecheat-ex31/
```

Code in `src/splits/`. Base-Pfad `/consolecheat-ex31/`.

## GitHub Pages

Der Workflow `.github/workflows/pages.yml` testet, baut und veröffentlicht `dist/` auf den Branch `gh-pages`. Einmalig in den Repo-Einstellungen: **Settings → Pages → Deploy from a branch → `gh-pages` / `(root)`**.
