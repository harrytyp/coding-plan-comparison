# Threads-Account vibeplan.cc: Konzept

## Stand X/Twitter

- Account: @vibeplancc (Name vibeplan). Login per Cookie in `/opt/data/.env` (`TWITTER_AUTH_TOKEN`, `TWITTER_CT0`).
- Posten: `twitter-cli` (jackwener/twitter-cli) unter `/opt/data/home/.local/bin/twitter`, Cookie-Auth, kein X-API-Guthaben. Bildupload per `--image`.
- Queue: `/opt/data/scripts/x_queue.json`, Cron `X Posts Queue (vibeplan)` taeglich 10:00 UTC, Skript `/opt/data/scripts/x_queue_post.py`.
- Profilfelder (Bio, Avatar, Header) und Anpinnen gehen nicht ueber die abgeschalteten Legacy-Endpunkte, dafuer Web-App nutzen.


Stand: 2026-12-30. Zielplattform: Threads (Meta), englischsprachige Post-Texte fuer Reichweite, Antworten also auch englisch.

## 1. Account anlegen

- Name: `vibeplan.cc`
- Handle, in dieser Reihenfolge probieren: `@vibeplan`, `@vibeplancc`, `@vibeplan.cc`, `@getvibeplan`
- Kategorie: Technik / Software, Profilbild: `docs/threads/profile.png` (1080x1080)
- Website: `https://vibeplan.cc`
- Bio (110 Zeichen): `AI coding plan prices, checked daily. Tokens per dollar, published quotas, sources. Open data, no referral links.`
- Angepinnter Post: Launch-Post mit dem Kernversprechen und Link auf die Startseite, Antwort darunter mit Datensatz-Link (`/data/latest.json`).

## 2. Linie

- Nummer zuerst, dann Satz. Jede Zahl steht so auf vibeplan.cc, mit Quelle und Datum.
- Keine Werbung, keine Affiliate-Links, keine Vermutungen. Wenn ein Anbieter eine Menge nicht nennt, steht das da ("does not publish").
- Kein Hype, keine Superlative ohne Zahl. Anbieter narrativ nicht runterreden; nur zeigen, wie die Abrechnung funktioniert.
- Kein Em-Dash, keine Emoji-Ketten, keine Aufruf-Formeln ("Save this post").

## 3. Drei Post-Typen

### A. Was sich geändert hat (Anlass: echte Änderung)

Trigger: neuer Eintrag im Changelog (aus Git), neuer Plan, Preis- oder Quota-Änderung im Scrape-Vergleich, eingestellter Plan.

Bild: `post-changes-<datum>.png`, erzeugt aus `latest.json` plus einer kurzen Item-Liste.

Regeln:
- Nur Nutzerrelevantes: neuer Tarif, Preis, Quota, Modell, Pause/Einstellung. Kein Tech-Kram (CI-Fix, Refactor).
- Maximal ein Änderungspost pro Tag, nicht jeder Lauf ergibt einen Post.
- Bei Fall wie heute (sechs Änderungen) bündeln, nicht sechsmal posten.

Text:
```
Six changes in AI coding plans, all from the vendors' own pages:

• Vercel Token Pass: $5 per team, up to $100 of list-price usage (multipliers apply)
• OpenKodo: Lite $4.99, Pro $19.90, per-model caps
• Qwen Token Plan Team: $20 / $75 / $180 per seat
• Google AI Plus and Antigravity free tier added
• RouterPlus Pass: new subscriptions paused
• Gemini Code Assist Standard/Enterprise: sales ended

All 153 plans, sources and dates: https://vibeplan.cc
```

### B. Was gerade gut ist (wöchentlich, Mittwoch)

Rechenweg: `latest.json` → pro Plan Median aus `modelRows[].normalizedPer1` (Requests pro Dollar), nur `disclosure` disclosed/partial, pausierte Pläne raus; alternativ gezielt: günstigster Plan mit Modell X, günstigster Plan mit Zero Retention, bester Gratis-Tarif.

Bild: `post-best-value-<datum>.png` (Top 3 mit Preis und Requests pro Dollar).

Regeln:
- Immer sagen, worauf sich die Zahl bezieht (Median über die veröffentlichten Modellpreise, Default-Nutzungsprofil).
- Nicht "bester Plan" nennen, sondern "die meisten Requests pro Dollar". Der Leser entscheidet, ob ihm die Modelle passen.
- Maximal drei Zeilen pro Bild.

Text (Beispiel heute):
```
Most requests per dollar right now (median across each plan's published model rates):

1. Step Plan Flash Max, $59: about 31,900 per dollar
2. Step Plan Flash Pro, $29: about 26,000 per dollar
3. OpenKodo Lite, $4.99: about 3,985 per dollar

Cheap is not the same as usable: check the models and per-model caps first. https://vibeplan.cc
```

### C. Abrechnungs-Mathematik (alle 1-2 Wochen)

Die Falle, die kein Anbieter groß erklärt: Multiplikatoren, 5h-Fenster, Wochenlimits, "Credits" die keine Tokenpreise sind, Pausen im ersten Tag.

Bild: `post-allowance-math-<datum>.png` (heute Vercel Token Pass).

Text (Beispiel heute):
```
"$5 for $100" is not 20x on every model. Vercel Token Pass uses a tier multiplier:
GLM 5.3 1x ($100), DeepSeek V4.1 Flash 2x ($50), Kimi K3/K3.1 Pro 4x ($25), GLM 5.3 Flash and Ergo 1.0 4x ($25).

We fold that into every model row, so requests per dollar reflect what you actually get: https://vibeplan.cc/plans/vercel-token-pass/
```

## 4. Bilder

- Format 1080x1350 (4:5), dunkler Grund `#05070A`, Mint `#6EE7C7`, Text hell `#F5F7F5`, Nebentexte `#8A9BA8`.
- Schrift: Barlow Condensed (Headline, `/opt/data/home/.fonts/BarlowCondensed-Medium.ttf`), DejaVu Sans (Text), DejaVu Sans Mono (Zahlen).
- Ein Gedanke pro Bild, größte Zahl zuerst. Unten immer `vibeplan.cc` und Datum, damit alte Screenshots als alt erkennbar sind.
- Generator: `python3 scripts/threads-cards.py` liest `public/data/latest.json`, schreibt nach `docs/threads/`. Bild in voller Auflösung posten, kein Recompress.
- Keine Website-Screenshots als Hauptbild (zu kleine Schrift), Charts nur als Zweitbild und nur als Raster in Originalgröße.

## 5. Ablauf pro Woche

- Montag: Datenlauf lesen, Changelog + geänderte Quellen (Script `node scripts/check.mjs` bzw. CI-Log). Gibt es User-relevantes, Post A bauen, sonst nichts.
- Mittwoch: Post B, Bild aus `latest.json` generieren, Zahl vorher gegen die Planseite prüfen.
- Freitag: Post C oder leer. Anlass sind Muster aus den Daten (Multiplikator, Fenster-Cap, Pause), keine Meinung.
- Antworten: 2-3 pro Woche in Coding-/AI-Threads, nur mit Zahl und Link, wenn es direkt passt. Kein Spam-Link unter fremde Posts.
- Erfolg messen: Klicks (`/go/`-Zähler, Cloudflare Analytics) und Speichern/Follower. Follower allein nicht als Ziel.

## 6. Technik später

- Karten-Generator in die CI hängen (`threads-cards.py` nach Build), dann liegt jede Version als PNG im Repo bzw. in einem `docs/threads/`-Ordner.
- Automatisches Posten ist bewusst nicht geplant: Threads-API braucht App-Review und Puffer; Text wird vorher gelesen, weil Zahlen und Anbieter-Namen schiefgehen können. Der Generator liefert Bild und Textbausteine, der Rest ist Copy-Paste.

## 7. Erste drei Posts (heute, fertig)

1. Bild `docs/threads/post-changes-2026-12-30.png`, Text aus Abschnitt 3A.
2. Bild `docs/threads/post-best-value-2026-12-30.png`, Text aus Abschnitt 3B.
3. Bild `docs/threads/post-allowance-math-2026-12-30.png`, Text aus Abschnitt 3C.


## 8. Graph-Posts mit Takes

Erzeugt von `python3 scripts/threads-charts.py` (Balkencharts, 1080x1350, gleiche Farben und Typo wie die Textkarten). Jeder Chart ein Gedanke, der Take steht im Text, nicht im Bild.

### Graph 1: Drei 5-$-Tarife
Bild: `post-chart-5usd-<datum>.png`
```
Three $5 plans, three different answers: $125 of DeepSeek usage (RouterPlus, paused for new subscribers), $100 of list-price usage (Vercel Token Pass, but only $25 of it on Kimi), $40 (OpenKodo Lite).

The sticker price says little. The allowance and the model it applies to say everything: https://vibeplan.cc
```

### Graph 2: Vercel Token Pass, $100 auf dem Papier
Bild: `post-chart-vercel-multiplier-<datum>.png`
```
Vercel Token Pass advertises "$100 of usage for $5". Per model it is $100 on GLM 5.3, $75 on GLM 5.4, $50 on DeepSeek V4.1 Flash, $25 on Kimi K3 or K3.1 Pro, $25 on GLM 5.3 Flash and Ergo 1.0.

The pass is fine. The multiplier is the product. Every model row on vibeplan.cc already reflects it: https://vibeplan.cc/plans/vercel-token-pass/
```

### Graph 3: OpenKodo Pro, ein Pool, acht Preise
Bild: `post-chart-openkodo-caps-<datum>.png`
```
OpenKodo Pro is a $200 pool. It buys $200 of DeepSeek V4.1 Flash, $180 of GLM 5.3 Flash, $150 of GLM 5.3, $80 of MiniMax M4, $50 of Claude Haiku 5.5 or $20 of Hunyuan 4. Mixing splits proportionally.

One plan, eight prices: https://vibeplan.cc/plans/openkodo-pro/
```

### Graph 4: Meiste Requests pro Dollar
Bild: `post-chart-value-top-<datum>.png`, Werte aus `latest.json` (Median `normalizedPer1`, disclosed/partial, pausierte raus).
```
Requests per dollar, top 6 among plans with disclosed quotas: Step Plan Flash Max ($59), Step Plan Flash Pro ($29), Step Plan Flash Plus ($13.99), Freebuff Starter ($8, partial), OpenKodo Pro ($19.90), OpenKodo Lite ($4.99).

Caveat: Step Plan only serves Step 3.7 and 3.5 Flash. The cheapest number only counts if the model is one you want. https://vibeplan.cc
```

Regel fuer Graph-Posts: hoechstens einer pro Woche, nie zwei Zahlen-Charts hintereinander, und wenn ein Take eine Einschraenkung braucht (pausiert, nur ein Modell, partial), steht sie im Text.


## 9. Animierte Grafiken (Backlog)

Daten: `data/history.jsonl` (taeglich `date` -> `{planId: {p: Preis, t: Tokens/Monat, d: disclosure}}`, Stand 98 Tage) und `data/latest.json` fuer aktuelle Werte.

Ideen mit Take:
1. **Preis-Zeitstrahl**: 9 Plans haben ihren Preis seit August geaendert (Kimi CN→USD, Qwen Pro 68→43, Command Code +8% Karten-/Listenpreis). Animation: Punkte wandern am Preisstrahl, Datum als Stempel. Take: "Wenige Preise bewegen sich, die meisten Aenderungen sind Korrekturen."
2. **Tokens pro Dollar**: Command Code Goat +50%, OpenCode Go +35% seit August, GLM -35%. Als Bar-Race oder Linien mit Label. Caveat: Nutzungsprofil aendert sich, Kurven springen (OpenCode Go 7x zwischen Sep und Okt), deshalb nur lange Linien mit Kommentar zeigen, keine Tages-Rennen.
3. **Wie viele Plaene es unter 10 $ gibt**: Anzahl Plaene je Preisband ueber die Zeit (Balken wachsen). Vorsicht: der Katalog ist selbst gewachsen (17 → 141 zwischen Aug und Okt), das ist Abdeckung, nicht Markt. Nur als "was wir jetzt sehen" erklaeren.
4. **Neu und weg**: Einblenden/ausblenden neuer Plaene (Vercel Token Pass, OpenKodo, Gemini Code Assist removal) als Kalender-Animation.

Technik: Frames mit PIL (wie `scripts/threads-charts.py`) und ffmpeg zu MP4/GIF; X spielt MP4 stumm, 1:1 oder 16:9, Erster Frame muss als Standbild funktionieren. Pro Animation ein Skript unter `scripts/`, Ausgabe nach `docs/threads/`. Keine Musik, kein Text-Sprech.
