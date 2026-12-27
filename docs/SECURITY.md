# Beveiliging, AVG, OWASP en ISO 27001

De VVL Planning App is **geen ISO 27001-gecertificeerd product**. Dit document beschrijft welke technische en organisatorische maatregelen in de applicatie zijn ingebouwd (inclusief de aanscherpingen uit de beveiligings- en AVG-hardening in PR #87–#92), gekoppeld aan OWASP Top 10 en ISO 27001-thema's, en welke verantwoordelijkheden bij de vereniging liggen.

Zie ook: [OVERDRACHT.md](OVERDRACHT.md) (beheer- en calamiteitenrunbook) en [FO-KEUZES.md](FO-KEUZES.md) (functionele AVG-keuzes).

---

## AVG (in de app)

| Recht / plicht | Maatregel in de applicatie |
|----------------|----------------------------|
| **Doelbinding** | Uitsluitend kantine- en vrijwilligersplanning. |
| **Dataminimalisatie** | Geen contactgegevens in roosters; personenlijst geeft `403` voor vrijwilligers; Admin ziet e-mail/telefoon gemaskeerd (`d***@…`, `06 **** 15`) + `lastLoginAt`; Barcommissie ziet contactgegevens voluit maar geen `lastLoginAt`. In de planning-Excel (`GET /api/planning/export.xlsx`) ontvangen niet-beheerders geen no-show/inhaal-redenen of clubbreed persoonsoverzicht en is het bereik begrensd tot max. 92 dagen *(PR #89)*. |
| **Profielfoto's** | Pasfoto's op `/uploads/photos/:filename` zijn alleen toegankelijk na authenticatie (`requireAuth`) met `Cache-Control: private, no-store` en `X-Content-Type-Options: nosniff`; het clublogo (`/logo.png`) blijft publiek *(PR #89)*. Upload: alleen JPG/PNG/WebP, max. 3 MB, willekeurige bestandsnaam en magic-bytes-controle. |
| **Inzage / kopie (art. 15/20)** | **Voorkeuren → Gegevens downloaden** exporteert profiel, inschrijvingen, ruilverzoeken, afwezigheden, gekoppelde kinderen/voogd, meldingen, vrijstelling en scheidsrechtersniveaus *(uitgebreid in PR #89)*; de export wordt ge-auditlogd. |
| **Rectificatie (art. 16)** | Barcommissie/Admin kan persoonsgegevens corrigeren; gebruiker kan eigen contactgegevens/voorkeuren aanpassen. |
| **Wissen / anonimiseren (art. 17)** | Account deactiveren of **Wis contact** / `DELETE /api/persons/:id` wist e-mail, telefoon, wachtwoord, sessies, pasfoto op schijf, afwezigheden (`PersonAbsence`), meldingen (`Notification`) en agendafeed (`CalendarFeed`), met optionele naamanonimisering (`{ anonymize: true }` → `Verwijderd lid #<id>`) en zonder namen/e-mail in de auditlog *(PR #89)*. |
| **Bewaartermijn** | Auditlogs: 24 maanden; contactgegevens van inactieve accounts: 24 maanden (`deactivatedAt`). Automatische dagelijkse opschoning via `maybeRunPrivacyCleanup()` *(PR #89)* naast handmatige uitvoering in Beheer. |
| **Back-upretentie** | Pre-deploy SQLite-snapshots op `/var/data/backups/` worden automatisch opgeschoond via `pruneOldBackups()` (`BACKUP_KEEP_COUNT=14`, `BACKUP_MAX_AGE_DAYS=30`, altijd minimaal 3 bewaard) *(PR #92)*. |
| **Informatieplicht** | Publieke pagina `/privacy` met contactpunt, EU-subverwerkers en jeugd/ouder-uitleg *(bijgewerkt in PR #89)*. |
| **Verwerkers** | Hosting (Render Frankfurt, EU) en SMTP-provider — het afsluiten van verwerkersovereenkomsten (art. 28 AVG) is een taak van de vereniging. |

Geen tracking- of marketingcookies.

---

## Sessies, tokens & CSRF

- **Sessies (`vvl_session`):** `HttpOnly; SameSite=Lax` (en `Secure` in productie / bij HTTPS) cookie met geldigheid van 30 dagen *(PR #90; naadloze dual-read migratie voor eventuele oudere `localStorage`-sessies, nieuwe logins schrijven niet meer naar `localStorage`)*. 
- **Token-hashing at-rest:** nieuwe sessie-, wachtwoordreset- en uitnodigingstokens worden als `sha256:<hex>` in SQLite opgeslagen (nooit als plaintext); `inviteToken` wordt niet meer in API-responses teruggegeven *(PR #90)*.
- **CSRF-bescherming:** muterende aanroepen (`POST`, `PUT`, `PATCH`, `DELETE`) met sessiecookie worden op `Origin`/`Referer` (same-origin / `CORS_ORIGIN` / `APP_URL`) en `X-Requested-With` gecontroleerd; cross-origin mutaties en `Origin: null` krijgen `403` *(PR #90)*.

---

## OWASP Top 10 (2021) — maatregelen

| # | Risico | Maatregel |
|---|--------|-----------|
| **A01** | Broken Access Control | Strikt rollenmodel (`Admin`, `Barcommissie`, `Teamcoördinator`, `Vrijwilliger`). Barcommissie kan geen Admin aanmaken, wijzigen, deactiveren of resetten; Teamcoördinator kan geen openstaande accounts van andere rollen/teams overschrijven *(PR #87)*. IDOR-controles op inschrijvingen, wedstrijden (`personId`), zoekfilters (e-mailzoeken alleen voor beheer) en geauthenticeerde `/uploads/photos/` *(PR #87, #89)*. |
| **A02** | Cryptographic Failures | `bcryptjs`-wachtwoordhashes (8–72 UTF-8 bytes), SMTP-wachtwoord versleuteld met AES-256-GCM (`MAIL_SECRET`, verplicht in productie), SHA-256-gehashte sessie-/reset-/uitnodigingstokens *(PR #90)*. |
| **A03** | Injection | Prisma ORM (geen ongevalideerde userinput in ruwe SQL), CSV-parser zonder `eval`, Excel-formule-injectiebescherming (cellen met `=`/`+`/`-`/`@` krijgen een voorloop-apostrof). |
| **A04** | Insecure Design | Rate-limiting op login (15 mislukte pogingen / 15 min), wachtwoord wijzigen (10 / 15 min), wachtwoord vergeten / reset / uitnodiging accepteren (10 / 15 min), uitnodigen (30 / 15 min) en algemene API (300 / min in productie) *(PR #87)*. Generiek `200`-antwoord bij wachtwoord vergeten met asynchrone mailverzending (geen account-enumeratie) *(PR #87)*. Productieslot `ALLOW_ENV_RESET` (standaard `false`) op `POST /api/settings/reset-environment` *(PR #87)*. |
| **A05** | Security Misconfiguration | Helmet (CSP in productie, HSTS 180 dagen, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, geen `X-Powered-By`), expliciete CORS-allowlist, `Cache-Control: no-store` op `/api`, geen stacktraces naar clients in productie. |
| **A06** | Vulnerable Components | Node.js `>= 20`, `npm audit` op 0 kwetsbaarheden gebracht, Prisma gepind op `6.12.0`, `--accept-data-loss` en hardcoded `admin123` uit scripts verwijderd *(PR #88)*. |
| **A07** | Identification & Auth | `HttpOnly`-sessiecookies, 30 dagen sessieduur, opschoning van verlopen sessies, wachtwoordbeleid min. 8 tekens (max. 72 bytes), constante timing met `bcrypt` ook bij onbekend e-mailadres. |
| **A08** | Software Integrity | Geen externe CDN-scripts in de applicatie-UI; strikte CSP `script-src 'self'` in productie. |
| **A09** | Security Logging & Monitoring | `AuditLog` voor o.a. wachtwoordwijzigingen, mailinstellingen, bulk-exports, bulk-mails en AVG-opschoning *(PR #87, #89)*; nooit wachtwoorden of e-mailadressen in serverlogs; geen persoonsnamen in delete/wipe-auditlogs. |
| **A10** | SSRF | Geen door gebruikers opgegeven externe fetch-URL's op de backend. |

---

## ISO 27001 — thema's (referentiekader, geen certificering)

| Annex-thema | Invulling in app / organisatie |
|-------------|--------------------------------|
| **Toegangsbeheer** | Rollenmodel met gescheiden bevoegdheden, `HttpOnly`-sessies en CSRF-bescherming |
| **Cryptografie** | `bcryptjs`, AES-256-GCM (`MAIL_SECRET`), SHA-256 token-hashing, HTTPS via Render |
| **Logging** | `AuditLog` met 24-maanden retentie, `/api/health` |
| **Back-up & continuïteit** | Persistente schijf `/var/data`, automatische pre-deploy `VACUUM INTO` back-ups + retentie, gedocumenteerde restore-procedure in [OVERDRACHT.md](OVERDRACHT.md) |
| **Privacy** | `/privacy`, geautomatiseerde 24-maanden opschoning, inzage-export en wissen/anonimiseren |
| **Leveranciers** | Vereniging sluit DPA met hoster (Render EU) en SMTP-provider |
| **Incidenten** | Calamiteiten-draaiboek in [OVERDRACHT.md](OVERDRACHT.md); geen stacktraces naar eindgebruikers |
| **Ontwikkeling** | ESLint, geautomatiseerde unit-/regressie-/security-tests (`npm test`, `npm run test:security`), PR-workflow zonder directe pushes op productie |

---

## Verantwoordelijkheden van de vereniging / beheerder

1. **HTTPS afdwingen** (automatisch geregeld op Render).
2. **Sterk en uniek `ADMIN_PASSWORD`** instellen in het Render-dashboard (nooit in git).
3. **`SEED_DEMO=false`** en **`ALLOW_ENV_RESET=false`** handhaven in productie.
4. **Verwerkersovereenkomsten (art. 28 AVG)** actueel houden met hostingpartij, SMTP-provider en eventuele externe beheerpartij.
5. **Geen echte persoonsgegevens** plaatsen op publieke demo- of testomgevingen.

> `GET /api/demo-accounts` retourneert in productie (`NODE_ENV=production` en `SEED_DEMO=false`) altijd een lege lijst.
