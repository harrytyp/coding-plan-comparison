# Monetarisierung: ehrliche Variante (Plan, Stand 2026-12-09)

Dieses Dokument haelt fest, was gemessen ist, was die Seite verspricht und welche
Bausteine daraus folgen. Es ist ein Plan, keine Freigabe: jeder Schritt mit
Infrastruktur-Wirkung braucht Koljas Okay.

## Ausgangslage (gemessen, nicht geschaetzt)

- **Traffic:** Cloudflare-Zone-Analytics via GraphQL (09.11. bis 09.12.2026):
  6.968 Pageviews in 31 Tagen, ~225/Tag roh. Grosser Bot-Anteil: die Fake-UA
  `iPhone OS 13_2_3` allein 36 % der Hits auf `/`, dazu ChatGPT-/bingbot-Crawler,
  Palo-Alto-Scanner, `python-requests` und Cloudflares `early hints`-Preload.
  Realistisch menschlich: 40 bis 70 pro Tag, also ~1.500 bis 2.000 im Monat.
- **Anbieter-Links:** alle 141 Plaene haben einen Link auf die Tarifseite des
  Anbieters (`data/plan-links.yml` -> `latest.json` -> Detail-Panel,
  `app.js:1917`). Der Link oeffnet in neuem Tab; er laeuft **nicht** ueber
  vibeplan.cc, ist also serverseitig nicht zaehlbar.
- **Versprechen der Seite:** „No analytics, no advertising … no third-party
  embeds" (`index.html:1974`) und „no affiliate links" (Footer, Disclaimer).
- **Changelog:** existiert automatisch (`scripts/changelog-from-git.mjs`), aber
  inhaltlich Commit-Titel („Strip serving suffixes …"), nicht Quota-Aenderungen.
  `feed.xml` ist derselbe Commit-Feed.
- **Change-Signal fuer echte Quota-Aenderungen liegt schon vor:**
  `scripts/fetch.mjs` setzt `changed` je Quelle im Manifest, `scripts/check.mjs`
  reportet es, `data/history.jsonl` (423 KB) haelt Preis/Tokens je Tag und Plan.

## Baustein A: Klicks zaehlen, ohne das Versprechen zu brechen

Ein Outbound-Klick ist fuer den Cloudflare-Proxy unsichtbar (er verlaesst die
Zone). Zwei Wege:

1. **Worker-Redirect (empfohlen):** `https://vibeplan.cc/go/<plan-id>` -> 302 auf
   die Anbieter-URL, Zaehler in derselben KV wie das Feedback (eine Zeile pro
   Tag und Anbieter, keine IP, kein Cookie). Der Link im Detail-Panel zeigt auf
   `/go/...`, Zaehlung ist serverseitig und bleibt first-party.
2. **Kein Tracking, nur Reihenfolge:** Klicks gar nicht messen und stattdessen
   die Anbieter anschreiben, bei denen die Datenlage am duennsten ist. Kostet
   nichts, liefert aber keine Zahlen fuer die Mail.

Bei Variante 1 muss der Datenschutztext um **einen** Satz ergaenzt werden
(„Beim Klick auf eine Tarifseite zaehlen wir anonym, welcher Anbieter aufgerufen
wurde; keine Cookies, keine IP-Speicherung."), sonst ist „no analytics" gelogen.
Cloudflare Web Analytics (JS-Beacon) bleibt draussen: das waere ein
Drittanbieter-Request und widerspricht dem Text direkt.

**Ehrliche Erwartung:** Klicks entstehen nur im Detail-Panel, nicht in der
Tabelle. Bei ~50 echten Besuchern/Tag sind das realistisch 20 bis 80 Klicks im
Monat gesamt, nicht pro Anbieter. Das reicht fuer eine Rangfolge, nicht fuer
Argumente in einer Verkaufsmail.

**Stand 09.12.2026: gebaut, Deploy offen.** Der Worker
(`worker/feedback-worker.js`) bedient jetzt drei Routen: `api/feedback*`,
`api/clicks*` und `go/*`. `GET /go/<plan-id>` antwortet mit 302 auf die
Tarifseite und zaehlt `cl:<YYYY-MM>:<provider>` in derselben KV. Bot- und
Prefetch-User-Agents werden weitergeleitet, aber nicht gezaehlt. Gelesen wird
ueber `GET /api/clicks?key=<READ_KEY>&month=YYYY-MM`. Die Tarifseiten kommen aus
`public/data/go-links.json` (9,7 KB, vom Build erzeugt), nicht aus dem 3,5-MB-
`latest.json`: dessen JSON.parse sprengt das 10-ms-CPU-Budget des Workers beim
Kaltstart. Als Rueckfall liest der Worker weiterhin `latest.json`. Die Seite
verlinkt ueber `/go/<plan-id>` (Detail-Panel und Punkte-Tabelle), `robots.txt`
sperrt `/go/`, und der Datenschutztext nennt den Zaehler in beiden Sprachen.

## Baustein B: Anbieter anschreiben

Sinnvoll erst nach ein paar Wochen Zaehlung, und dann mit dem, was wirklich
gemessen ist („X Klicks im letzten Monat auf euren Tarif-Link"), nie mit einer
Traffic-Behauptung. Ein Anbieter kann die Besucherzahl nachpruefen, eine
aufgeblasene Zahl zerstoert genau den Punkt, der die Seite interessant macht:
Unabhaengigkeit.

Programme, die auf der Anbieter-Domain belegt sind, stehen in
`data/partner-programs/classified.json` (Ergebnis 09.12.2026, 40 von 40 Anbietern
geprueft, jede Beleg-URL per HTTP 200 nachgeholt). Verzeichnisse wie
openaffiliate.dev sind kein Nachweis und tauchen dort nur als Hinweis auf.

Kurzfassung: **3 von 40** zahlen einem Portal wirklich Cash und nehmen
Bewerbungen an (Kilo 9,50 bis 99,50 USD je Abschluss, OpenDesign 10 Prozent,
Standard Compute 10 USD pauschal), 1 weiteres hat ein nicht einsehbares
Portal (Freebuff), 2 sind fuer diese Seiten groesse gesperrt (Lovable verlangt
10.000+ Follower oder Monatsbesucher, Google Cloud nur USA/Kanada), 11 sind
Firmen-/Reseller-Programme ohne Publisher-Provision, 4 sind beendet (Cursor,
opencode, StepFun, MiniMax), 7 voellig ohne Programm. Das sind rund 7 Prozent,
nicht die im Vorschlag genannten 40.


## Baustein C: Quota-Aenderungen sichtbar machen (ohne Newsletter)

Der Newsletter ist der teuerste Teil der Idee: Massenmail braucht einen echten
Versender (Buttondown, Listmonk auf dem NAS, Cloudflares `send_email` schickt
nur an verifizierte Adressen), dazu Double-Opt-in und eine Liste, die erst
existieren muss. Bei ~2.000 echten Besuchern im Monat ist „500+ Abonnenten"
nicht in Sicht.

Der guenstige Teil liegt schon im Repo: aus `manifest.sources[].changed` plus
`data/history.jsonl` laesst sich ein **eigener Atom-Feed nur mit Quota- und
Preisaenderungen** bauen (`/changes.xml`) und eine Sektion „Was sich geaendert
hat" auf der Seite, die genau das zeigt: Plan, Feld, alt -> neu, Datum,
Quelle. Kein Cookie, kein Drittanbieter, kein Versender, und es ist der Feed,
den ein wiederkehrender Nutzer wirklich abonnieren will (im Gegensatz zum
Commit-Feed).

Reihenfolge, wenn es nach Aufwand geht: `/changes.xml` -> Sektion auf der Seite
-> optional E-Mail-Alert nur, wenn sich Abonnenten zeigen.

## Was das realistisch einbringt

Bei 1.500 bis 2.000 echten Besuchern im Monat und Affiliate-Saetzen im
Bereich 10 bis 30 % auf Abos: 0 bis 15 EUR im Monat, mit Glueck etwas mehr.
Sponsored Listing ist bei dieser Groesse der ehrlichere Hebel, aber es kollidiert
mit „independent & informational" und muss sichtbar als Werbung markiert werden.
Datenlizenz/API-Zugriff auf den Datensatz ist die Variante, die zur Positionierung
passt und keine Klicks braucht.
