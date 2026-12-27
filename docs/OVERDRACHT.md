# Overdrachtsdossier — VVL Planning App

Dit document is het technische en operationele overdrachtsrunbook voor de **VVL Planning App** van **V.V. Lekkerkerk** (`https://planning.vvlekkerkerk.nl`). Het is geschreven zodat een externe ontwikkelaar of beheerpartij vanaf dag 1 veilig kan ontwikkelen, testen, deployen en incidenten kan afhandelen.

Zie ook:
- Beveiliging & AVG: [SECURITY.md](SECURITY.md)
- Functionele keuzes: [FO-KEUZES.md](FO-KEUZES.md)
- Gebruikershandleiding: [WERKBESCHRIJVING.md](WERKBESCHRIJVING.md) en [handleiding/README.md](handleiding/README.md)
- Render-notities: [RENDER-DEMO.md](RENDER-DEMO.md)

---

## 1. Applicatie-overzicht & architectuur

### Tech stack
- **Runtime:** Node.js (`>= 20`, ES modules)
- **Backend:** Express 4 (`src/backend/server.js`), Helmet, CORS, `express-rate-limit`, `bcryptjs`, `nodemailer`, `pdfkit`, `multer`, `qrcode`
- **Database & ORM:** SQLite via Prisma 6 (`src/backend/prisma/schema.prisma`, 26 modellen)
- **Frontend:** React 19, React Router 7, Vite 6, Tailwind CSS 3 (`src/frontend/`)
- **Productie-serving:** In productie serveert de Express-server zowel `/api/*` als de gebouwde frontend uit `dist/`.

### Mappenstructuur
| Pad | Inhoud |
|-----|--------|
| `src/backend/server.js` | Express-entrypoint, security headers (Helmet/CSP), CORS, rate limits, `/api/health`, router-registratie en statische frontend |
| `src/backend/routes/` | 16 API-routers (`auth`, `persons`, `teams`, `matches`, `activities`, `serviceRules`, `services`, `enrollments`, `planning`, `pdf`, `swaps`, `notifications`, `settings`, `calendar`, `tournaments`, `referees`) |
| `src/backend/lib/` | Domeinlogica, authenticatie/autorisatie, PDF/Excel-generatie, e-mail + encryptie, AVG-opschoning, deploy- en herstelhelpers |
| `src/backend/prisma/` | `schema.prisma` en additieve SQL-migraties onder `migrations/` |
| `src/frontend/` | React-app (`pages/`, `components/`, `utils/`, `agenda/`, `scheids/`, `toernooi/`, `public/`) |
| `scripts/` | Startscript voor Render (`render-start.js`), test-suite (`unit-checks.js` e.a.), back-up (`backup-db.js`) en beheerhulp (`reset-password.js`) |
| `docs/` | Overdrachts-, security-, functionele en gebruikersdocumentatie |

### Rollenmodel (`src/backend/lib/roles.js`)
| Rol | Rechten & afbakening |
|-----|----------------------|
| **Admin** | Volledig beheer inclusief systeem- en mailinstellingen, feature-toggles, uitnodigingen en PDF/Excel-overzichten. Ziet e-mail en telefoon van andere personen gemaskeerd (`d***@…`, `06 **** 15`) en ziet `lastLoginAt`. |
| **Barcommissie** | Clubplanning, diensten, wedstrijden en personenbeheer. Ziet contactgegevens voluit, maar géén `lastLoginAt`. Mag géén Admin-accounts aanmaken, wijzigen, deactiveren of resetten *(aangescherpt in PR #87)*. |
| **Teamcoördinator** *(label: Bardienstcoördinator)* | Zelfde als vrijwilliger, plus leden en ouders van eigen team(s) op teamdiensten zetten en uitnodigen. Kan geen openstaande accounts van andere rollen of teams overschrijven *(PR #87)*. |
| **Vrijwilliger** | Zelf inschrijven op open diensten, ruilverzoeken doen en eigen gegevens inzien/downloaden. Geen toegang tot de clubbrede personenlijst. |

- **Jeugd / ouder-koppeling:** `Person.guardianId` koppelt een jeugdlid aan een ouder/voogd (zelfreferentie op `Person`). Ouders kunnen daarmee voor gekoppelde jeugdleden inschrijven zonder dat minderjarigen een eigen login nodig hebben.
- **Legacy-aliassen:** `canonicalAccessRole()` vertaalt oude rolwaarden `Bestuur` → `Admin` en `Coördinator` → `Barcommissie`.

---

## 2. Lokaal opstarten & testen

### Vereisten
- Node.js `>= 20` en npm

### Stappen
1. Installeer dependencies:
   ```bash
   npm ci
   ```
2. Maak een lokale `.env` aan op basis van `.env.example`:
   ```bash
   cp .env.example .env
   ```
   Vul minimaal `DATABASE_URL`, `ADMIN_EMAIL` en een eigen `ADMIN_PASSWORD` in.
3. Genereer de Prisma-client (en initialiseer alleen lokaal een lege ontwikkeldatabase):
   ```bash
   npm run db:generate
   # Alleen voor een nieuwe lokale dev-database (NOOIT op productie):
   npm run db:push
   ```
4. Start backend (poort `3001`) en frontend (poort `5173`):
   ```bash
   npm run dev
   ```

### Kwaliteitscontroles & tests
```bash
npx eslint .                   # Linting (0 errors/warnings vereist)
node scripts/unit-checks.js    # Unit- en regressietests (ook: npm test)
npm run build                  # Productiebuild van de frontend naar dist/
```

Aanvullende testscripts (lokaal tegen een draaiende server of test-DB):
- `npm run test:api` (`scripts/api-smoke-test.js`)
- `npm run test:accept` (`scripts/acceptance-test.js`)
- `npm run test:security` (`scripts/security-retest.mjs`)

---

## 3. Productie-omgeving & deploy (Render)

De productie-omgeving is vastgelegd in `render.yaml`:

| Onderdeel | Waarde |
|-----------|--------|
| **Render-service** | `vvl-planning-demo` (plan: `starter`, regio: `frankfurt` / EU) |
| **Live URL** | `https://planning.vvlekkerkerk.nl` |
| **Auto-deploy** | Automatisch vanuit branch `master` |
| **Build command** | `npm install --include=dev && npm run build:render` |
| **Start command** | `npm run start:render` (`scripts/render-start.js`) |
| **Health-check** | `GET /api/health` → verwacht `200 OK` met `{"ok":true,"name":"VVL Planning App","db":true}` |
| **Persistente schijf** | Disk `vvl-data` (1 GB), gemount op `/var/data` |

### Bestanden op de persistente schijf (`/var/data`)
- `/var/data/vvl.db` — live SQLite-database (automatisch geselecteerd via `DATA_DIR=/var/data` in `src/backend/lib/dataDir.js`)
- `/var/data/backups/` — automatische pre-deploy SQLite-snapshots (`vvl-<timestamp>.db`)
- `/var/data/uploads/` — geüploade profielfoto's (`/var/data/uploads/photos/`)
- `/var/data/applied-migrations.json` — registratie van uitgevoerde additieve SQL-migraties
- `/var/data/deploy-status.json` — statusrapport van de laatste start/deploy

### Belangrijke productie-instellingen
- `NODE_ENV=production`, `SEED_DEMO=false`, `TRUST_PROXY=1`, `DATA_DIR=/var/data`, `APP_URL=https://planning.vvlekkerkerk.nl`.
- `ADMIN_PASSWORD` staat met `sync: false` uitsluitend in het Render-dashboard (nooit in git).
- `MAIL_SECRET` wordt door Render gegenereerd en versleutelt het SMTP-wachtwoord in de database.

---

## 4. Database, migraties & harde productieregels

### Gouden regel: NOOIT `prisma db push` op productie
- Voer **nooit** `prisma db push` (en zeker nooit `--accept-data-loss`) uit op de productiedatabase. SQLite herbouwt bij `db push` tabellen en kan bestaande data of relaties verliezen.
- In PR #88 is `--accept-data-loss` uit `package.json` verwijderd en is een productieblokkade op `db:push` toegevoegd.
- Schemawijzigingen voor productie gaan **uitsluitend via additieve SQL-migraties**:
  1. Voeg een nieuw SQL-bestand toe onder `src/backend/prisma/migrations/<YYYYMMDDHHMMSS_naam>/migration.sql` (alleen additieve statements zoals `CREATE TABLE IF NOT EXISTS` en `ALTER TABLE ... ADD COLUMN ...`).
  2. Registreer de migratienaam in `LIVE_MIGRATIONS` in `src/backend/lib/liveDeploy.js`.
  3. `scripts/render-start.js` voert nieuwe migraties eenmalig en idempotent uit via `applyNamedMigrationsOnce()` (bijgehouden in `/var/data/applied-migrations.json`), altijd **ná** een geverifieerde back-up.

### Back-ups & retentie
- **Automatisch bij elke deploy:** `scripts/render-start.js` maakt vóór migraties een consistente back-up via `VACUUM INTO` (met `PRAGMA wal_checkpoint(FULL)` + bestandskopie als terugval) in `/var/data/backups/vvl-<timestamp>.db`. Als het back-upbestand ontbreekt of leeg is, stopt het opstartproces direct (`exit 1`).
- **Handmatige back-up:** `npm run db:backup` (`scripts/backup-db.js`, gebruikt `BACKUP_DIR` of `./backups`).
- **Automatische back-upretentie *(toegevoegd in PR #92)*:** direct na de deploy-back-up ruimt `pruneOldBackups()` oude snapshots op:
  - `BACKUP_KEEP_COUNT` — maximaal aantal bewaarde snapshots (standaard `14`; harde ondergrens: altijd minimaal de **3** nieuwste).
  - `BACKUP_MAX_AGE_DAYS` — maximale leeftijd in dagen (standaard `30`).
  - Raakt uitsluitend bestanden met patroon `vvl-YYYY-MM-DDTHH-MM-SS*.db` (en bijbehorende `-wal`/`-shm`).

### Herstelprocedure (restore van een back-up)
1. **Schrijfverkeer stoppen:** open de Render Shell van `vvl-planning-demo` of zet de service kort op *Suspend* (als je via een onderhoudsshell werkt) zodat SQLite niet tegelijk beschreven wordt.
2. **Veiligheidskopie van de huidige situatie maken:**
   ```bash
   cp /var/data/vvl.db "/var/data/backups/pre-restore-$(date +%Y%m%d-%H%M%S).db"
   ```
3. **Juiste back-up kiezen:**
   ```bash
   ls -lh /var/data/backups/vvl-*.db
   ```
4. **Terugzetten (verwijder oude WAL/SHM-bestanden van de live DB):**
   ```bash
   rm -f /var/data/vvl.db-wal /var/data/vvl.db-shm
   cp /var/data/backups/vvl-<timestamp>.db /var/data/vvl.db
   ```
5. **Herstarten & verifiëren:** herstart de Render-service, controleer in de logs van `[render-start]` de aantallen personen, diensten en inschrijvingen, en controleer `GET /api/health`.

### Harde dataregels voor productie
- **Bestaande inschrijvingen (`Enrollment`)** en **handmatige of al ingevulde diensten** mogen nooit worden gewist of overschreven door synchronisatie- of opstartscripts.
- **Handmatige verwijderingen van de barcommissie** mogen nooit automatisch worden teruggeplaatst.
- **Omgeving opschonen (`POST /api/settings/reset-environment`):** mag op productie nooit worden gebruikt. In PR #87 is een productieslot toegevoegd: het endpoint weigert in productie met `403` tenzij `ALLOW_ENV_RESET=true` expliciet in de environment is gezet.

---

## 5. Feature-toggles & uitgeschakelde modules

In de tabel `ClubSettings` (`src/backend/prisma/schema.prisma`) staan drie optionele modules standaard **uit** (`false`) op productie:

| Veld in `ClubSettings` | Module | Endpoint | Verwachte status op live |
|------------------------|--------|----------|--------------------------|
| `calendarEnabled` | Agenda-koppeling (iCal) | `/api/calendar/feed.ics` | `404` |
| `tournamentsEnabled` | Toernooien | `/api/tournaments` | `404` |
| `refereesEnabled` | Scheidsrechters | `/api/referees` | `404` |

### Verificatie na iedere deploy
```bash
curl -s https://planning.vvlekkerkerk.nl/api/health
# Verwacht: {"ok":true,"name":"VVL Planning App","db":true}

for path in /api/calendar/feed.ics /api/tournaments /api/referees; do
  code=$(curl -s -o /dev/null -w "%{http_code}" "https://planning.vvlekkerkerk.nl${path}")
  echo "${path} -> ${code}"
done
# Verwacht voor alle drie: 404
```

---

## 6. E-mail (SMTP) & beveiligde configuratie

- **Configuratie in de app:** **Beheer → E-mail** (tabel `MailSettings`). Ondersteunt eigen SMTP-host of Gmail, inclusief een testmail-knop.
- **Versleuteling at-rest (`src/backend/lib/secrets.js`):** het SMTP-wachtwoord wordt versleuteld opgeslagen met **AES-256-GCM** (`enc:v1:<iv>:<tag>:<ciphertext>`) met een SHA-256-sleutel afgeleid van `MAIL_SECRET`.
  - In productie is `MAIL_SECRET` verplicht; zonder deze variabele weigert de app het SMTP-wachtwoord op te slaan of te lezen.
  - Gebruik **nooit** de publieke `APP_URL` als `MAIL_SECRET`.
  - **Let op bij rotatie van `MAIL_SECRET`:** sla het SMTP-wachtwoord direct daarna opnieuw op via **Beheer → E-mail**, zodat het opnieuw wordt versleuteld met de nieuwe sleutel.
- **Volledig env-overzicht:** zie [`.env.example`](../.env.example). Variabelen gemarkeerd met *(PR #87)* of *(PR #92)* (`ALLOW_ENV_RESET`, `BACKUP_KEEP_COUNT`, `BACKUP_MAX_AGE_DAYS`) worden actief zodra die PR's op `master` zijn gemerged.
- **Wachtwoord veilig resetten:**
  - Via de inlogpagina (**Wachtwoord vergeten**, indien SMTP actief is).
  - Via **Beheer → Personen** (alleen een Admin kan een ander Admin-wachtwoord resetten).
  - Via CLI op de server (noodgeval):
    ```bash
    node scripts/reset-password.js <email> '<nieuw-sterk-wachtwoord>'
    ```
    Gebruik nooit hardcoded standaardwachtwoorden zoals `admin123`.

---

## 7. AVG / Privacy & verwerkersoverzicht

Zie [SECURITY.md](SECURITY.md) en [FO-KEUZES.md](FO-KEUZES.md) voor het volledige beveiligings- en privacykader.

### Verwerkte persoonsgegevens
- **Stamgegevens (`Person`):** naam, optioneel lidnummer (`personNumber`), e-mailadres, telefoonnummer, optionele pasfoto (`/uploads/photos/`, achter authenticatie sinds PR #89), rol, teamkoppeling, dienstverplichting/vrijstelling/inhaalstatus, beschikbaarheidsvoorkeuren en inlog-/auditgegevens.
- **Minderjarigen / jeugdleden:** gekoppeld aan een ouder/voogd via `guardianId`; ouders beheren de inschrijvingen voor hun kind.
- **Operationele data:** inschrijvingen (`Enrollment`), ruilverzoeken (`SwapRequest`), afwezigheden (`PersonAbsence`), meldingen (`Notification`), agendafeed (`CalendarFeed`) en auditlogs (`AuditLog`).

### Retentie & rechten van betrokkenen
- **Bewaartermijn:** **24 maanden** voor auditlogs (`auditRetainMonths`) en contact-/inloggegevens van gedeactiveerde accounts (`inactiveRetainMonths`).
  - Sinds PR #89 draait `maybeRunPrivacyCleanup()` automatisch 1× per dag (en blijft handmatig uitvoerbaar via **Beheer → Club**).
  - Roosterhistorie (inschrijvingen/verplichtingen) blijft behouden voor de clubplanning.
- **Inzage & dataportabiliteit (art. 15/20 AVG):** iedere ingelogde gebruiker kan zijn gegevens downloaden via **Voorkeuren → Gegevens downloaden** (inclusief afwezigheden, gekoppelde kinderen/voogd, meldingen, vrijstelling en scheidsrechtersniveaus sinds PR #89).
- **Wissen & anonimiseren (art. 17 AVG):** via `wipePersonContact()` / `DELETE /api/persons/:id` worden contactgegevens, pasfoto op schijf, afwezigheden, meldingen, sessies en agendafeed verwijderd, met optionele naamanonimisering (`{ anonymize: true }` → `Verwijderd lid #<id>`) zonder namen in de auditlog *(PR #89)*.

### Subverwerkers & overdrachtspunten (art. 28 AVG)
| Partij | Rol | Aandachtspunt bij overdracht |
|--------|-----|------------------------------|
| **Render** (regio Frankfurt, EU) | Hosting & persistente opslag | Verwerkersovereenkomst (DPA) ligt bij de vereniging (verwerkingsverantwoordelijke). |
| **SMTP-provider** (door club gekozen) | Verzenden van uitnodigingen, resetmails en herinneringen | Controleer bestaande afspraken / DPA met de mailprovider. |
| **Nieuwe beheerpartij** | Technisch beheer & doorontwikkeling | Sluit een verwerkersovereenkomst (art. 28 AVG) vóór toegang tot live data; roteer na overdracht `ADMIN_PASSWORD`, Render-toegang, GitHub-rechten en zonodig `MAIL_SECRET`. |

---

## 8. Calamiteiten & bekende aandachtspunten

### Calamiteiten-draaiboek
1. **Kapotte deploy / app start niet op:**
   - Open de Render-logs en zoek naar `[render-start]` of uncaught exceptions.
   - Voer in het Render-dashboard een **Rollback** uit naar de vorige gezonde deploy.
   - Controleer of de database intact is; zet alleen indien nodig de pre-deploy back-up uit `/var/data/backups/` terug (zie §4).
   - Verifieer `GET /api/health` en controleer dat de 3 uitgeschakelde modules `404` teruggeven.
2. **Volle schijf (`/var/data`, 1 GB):**
   - Controleer ruimte via Render Shell: `df -h /var/data && du -sh /var/data/*`.
   - Controleer of back-upretentie (`BACKUP_KEEP_COUNT`, `BACKUP_MAX_AGE_DAYS`, PR #92) actief is en verwijder zonodig oudere bestanden uit `/var/data/backups/` (laat altijd minimaal de 3 nieuwste staan).
   - Vergroot bij structurele groei de Render-disk in `render.yaml` en het Render-dashboard.
3. **Vergeten admin-wachtwoord:**
   - Gebruik eerst **Wachtwoord vergeten** op het inlogscherm (als SMTP actief is).
   - Werkt mail niet, open de Render Shell en draai:
     ```bash
     node scripts/reset-password.js admin@vvl.local '<nieuw-sterk-wachtwoord>'
     ```
   - Werk daarna ook `ADMIN_PASSWORD` in het Render-dashboard bij.

### Bekende technische aandachtspunten (toekomstige opschoonlijst)
Onderstaande punten zijn tijdens de code-audit geïdentificeerd en bewust **niet** in deze documentatie-PR aangepast om merge-conflicten te voorkomen en productie stabiel te houden:

1. **Eenmalige startup-herstelmodules (`scripts/render-start.js`):**
   Deze 5 gerichte herstelmodules draaien nog bij opstarten en kunnen na verificatie op productie in een later onderhoudsmoment worden uitgefaseerd:
   - `src/backend/lib/activityPlanningRepair.js`
   - `src/backend/lib/orphanNoShowRepair.js`
   - `src/backend/lib/publishedDraftRepair.js`
   - `src/backend/lib/unpublishedAutoRepair.js`
   - `src/backend/lib/weekdayTeamDutyRepair.js`
   *(Daarnaast bevat `scripts/render-start.js` algemene herstelhelpers uit `src/backend/lib/liveRepairs.js` en `src/backend/lib/restoreMissingSecondPlanning.js`.)*
2. **Grote bestanden (opgesplitst):**
   - `src/frontend/pages/Beheer.jsx` — opgesplitst in tabmodules onder `src/frontend/pages/beheer/` (`ClubBeheer.jsx`, `DienstenBeheer.jsx`, `TeamsBeheer.jsx`, `PlanningBeheer.jsx`, `MailBeheer.jsx`).
   - `src/frontend/pages/PersonenBeheer.jsx` — opgesplitst in submodules onder `src/frontend/pages/personen/` (`constants.js`, `PersonFilters.jsx`, `PersonTable.jsx`, `PersonRowActions.jsx`, `PersonFormModal.jsx`, `PersonAbsencesEditor.jsx`, `PersonImport.jsx`).
   - `src/backend/routes/persons.js` — opgesplitst in deelrouters onder `src/backend/routes/persons/` (`helpers.js`, `exportRoutes.js`, `importRoutes.js`, `accountRoutes.js`, `absenceRoutes.js`, `childrenRoutes.js`, `photoRoutes.js`, `crudRoutes.js`).
