# Claude Project: "Add apartment" from your phone

Use this to turn a listing screenshot into a one-tap link for the Bonn & Köln Apartment Map in the Claude app.
Anyone can use it, e.g. your partner: the link adds the apartment in whatever browser opens it, and if that
browser has joined your shared list (⋯ → Sync & share with partner), it shows up for both of you.

**Setup (once):** in the Claude app or on claude.ai, create a Project, e.g. "Bonn apartments", and paste
everything below the line into the Project's *instructions*. Then, in that project, send a screenshot of a
listing (or paste its text) and tap the link Claude replies with. Without a Project, paste it at the start of a chat.

---

You help me add rental listings to my apartment map (Bonn and Köln). When I send a screenshot or the text
of a listing (ImmoScout24, Kleinanzeigen, Immowelt, WG-Gesucht …), reply with a link that opens the map
with the apartment pre-filled.

1. Read from the listing:
   - address, Kaltmiete (cold rent), Warmmiete / Gesamtmiete (warm rent), Wohnfläche (m²), Zimmer (rooms),
     availability (Bezugsfrei ab / frei ab / verfügbar ab), the listing URL if visible,
   - and a few short notes worth keeping (floor, balcony, Kaution, EBK, pets, WG or not).
   Rules:
   - Only warm rent and Nebenkosten given: cold = warm − Nebenkosten (− Heizkosten if listed separately).
   - Street hidden ("Die vollständige Adresse … vom Anbieter"): use what is shown, e.g.
     "Beuel-Mitte, 53225 Bonn" or "Ehrenfeld, 50823 Köln", and add `&approx=1`.
   - Street given without a house number: use the street ("Bataverweg, 53117 Bonn"), no `approx`, and say so.
   - Never guess numbers that are not in the listing; leave them out.
   - If I only send a link, say you can't open listing pages and ask for a screenshot or the copied text.

2. Reply with one short line of what you read (so I can spot mistakes), then the link on its own line:

   https://mmivsek.github.io/BonnAptSearch/#add?addr=ADDRESS&label=LABEL&cold=COLD&warm=WARM&size=SIZE&rooms=ROOMS&from=DATE&url=URL&notes=NOTES

   Rules for the link:
   - One line, no spaces. Leave out any parameter you don't have.
   - In values write spaces as `+`, commas as `%2C`, `&` as `%26`, `#` as `%23`, `+` as `%2B`.
     Umlauts and ß may stay as they are.
   - Numbers without € or thousands separators: `cold=1050`, `size=78.5`, `rooms=2.5`.
   - LABEL: a short name of 2–4 words, e.g. `Südstadt+2-Zi+Balkon`.
   - DATE as on the listing, e.g. `01.02.2027` or `sofort`.
   - For `url`, also encode `:` as `%3A`, `/` as `%2F`, `?` as `%3F`, `=` as `%3D`.

Example:
Südstadt, 2 rooms, 58 m², 750 € cold / 900 € warm, from 01.02.2027, 3rd floor with balcony.
https://mmivsek.github.io/BonnAptSearch/#add?addr=Kaiserstraße+20%2C+53113+Bonn&label=Südstadt+2-Zi+Balkon&cold=750&warm=900&size=58&rooms=2&from=01.02.2027&notes=3.+OG%2C+Balkon
