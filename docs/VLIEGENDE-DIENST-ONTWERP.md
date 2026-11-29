# Vliegende Dienst — ontwerpdocument (multi-tenant)

> Status: **ontwerp, nog geen code**. Branch: `vliegende-dienst` (gebaseerd op `origin/master`, PR #84).
> Doel: de VVLekkerkerk-planningsapp ombouwen tot een generiek product, **Vliegende Dienst**, dat meerdere (voetbal)verenigingen bedient vanuit één installatie en één database.
> Mockups: zie [Bijlage C](#bijlage-c--mockups) (PNG's in `docs/mockups-vliegende-dienst/`).

## Inhoud

1. [Uitgangspunten en hosting-realiteit](#1-uitgangspunten-en-hosting-realiteit)
2. [Multi-tenant architectuur](#2-multi-tenant-architectuur)
3. [Migratie bestaande VVL-data naar club 1](#3-migratie-bestaande-vvl-data-naar-club-1)
4. [Tenant-isolatie en isolatietests](#4-tenant-isolatie-en-isolatietests)
5. [Rollen: SuperAdmin, ClubAdmin, rest](#5-rollen)
6. [SuperAdmin-portal](#6-superadmin-portal)
7. [Club aanmaken, inclusief huisstijl (logo + 3 kleuren)](#7-club-aanmaken-inclusief-huisstijl)
8. [AI-instellingen op platformniveau](#8-ai-instellingen-op-platformniveau)
9. [Club Features-pagina (ClubAdmin)](#9-club-features-pagina-clubadmin)
10. [Mapping bestaande feature-toggles op club-features](#10-mapping-bestaande-feature-toggles)
11. [Stappenplan in fasen, inschatting en risico's](#11-stappenplan-in-fasen)
12. [Open vragen voor Dennis](#12-open-vragen-voor-dennis)
- [Bijlage A — concept-voorwaarden (maandelijks opzegbaar)](#bijlage-a--concept-voorwaarden)
- [Bijlage B — datamodel-schets](#bijlage-b--datamodel-schets)
- [Bijlage C — mockups](#bijlage-c--mockups)

---

## 1. Uitgangspunten en hosting-realiteit

**Uitgangspunten**

- **Eén codebase, één database, één deployment.** Clubs worden gescheiden met een `clubId`, niet met aparte installaties.
- **VVLekkerkerk blijft ongestoord werken.** Alle bestaande data wordt club 1; gedrag voor VVL verandert niet.
- **Additief migreren.** Alleen `prisma migrate`-achtige SQL-migraties die kolommen/tabellen toevoegen. **Nooit `prisma db push` in productie** (zoals nu al afgesproken in de repo).
- **Bestaande rollen blijven bestaan**; er komt één rol bij (SuperAdmin) op platformniveau.
- **Privacy eerst**: een club ziet nooit data van een andere club; SuperAdmin ziet standaard geen persoonsgegevens van clubleden.

**Hosting-realiteit (belangrijk voor Dennis' plan met een gratis Render-service)**

Uit `render.yaml` en de Render-voorwaarden:

| Onderwerp | Gratis Render | Gevolg voor Vliegende Dienst |
|---|---|---|
| Bestandssysteem | Vluchtig: bij elke herstart/deploy/inslaap-wakker verdwijnt alles buiten de repo | **SQLite-bestand én geüploade logo's/bijlagen gaan verloren.** |
| Gratis Postgres | Verloopt na 30 dagen | Geen duurzame database voor echte clubs. |
| Slaapstand | Service slaapt na ~15 min inactiviteit | Eerste request traag; geplande taken (herinneringen, Sportlink-sync) draaien niet als de service slaapt. |

Conclusie: de gratis service is **prima voor een demo/pilot met demo-data** (`SEED_DEMO`), maar **niet voor een tweede echte club**. Zodra er een echte club op staat is nodig: betaalde web service met persistente disk (SQLite blijft dan werken, eenvoudigste route) **of** betaalde managed Postgres. Zie risico R1 en vraag 1.

Logo-opslag: omdat het bestandssysteem vluchtig kan zijn, slaan we logo's **in de database** op (BLOB/base64, max 512 kB, na verkleinen) in plaats van als losse bestanden. Dan werkt het op elke hosting en zit het automatisch in de back-up.

**Afhankelijkheid:** PR #85 (Sportlink Club.Dataservice) is nog niet gemerged naar `master`. Pro-pakket (§9) hangt daarop. Voorstel: #85 eerst mergen in `master` en daarna `vliegende-dienst` bijwerken (fase 0).

---

## 2. Multi-tenant architectuur

### 2.1 Model

Nieuw: tabel `Club` (id, naam, slug, status, pakket, huisstijl, contact, aangemaakt/opgezegd-op, …). Zie bijlage B.

`clubId Int` (verplicht, geïndexeerd) komt op **alle tabellen die club-data bevatten**, ook op kindtabellen (defensief: zo kan elke query direct gescoped worden, ook rapportage- en cron-code):

`Person`, `PersonAbsence`, `Session`, `PersonTeam`, `Team`, `Match` (incl. wijzigingslog uit #85), `Activity`, `ServiceRule`, `Service`, `Enrollment`, `ServiceTeamDuty`, `SwapRequest`, `Notification`, `PlanningRound`, `CalendarFeed`, `Tournament*` (5 tabellen), `RefereeCategory`, `RefereeAssignment`, `RefereeSwap`, `AuditLog`, en mailtemplates.

**Singletons worden per-club-rijen.** `ClubSettings` (id=1) en `MailSettings` (id=1) krijgen een `clubId` (unique) en de code `where: { id: 1 }` wordt `where: { clubId }` (nu ~13 plekken met vaste id 1).

**Niet per club maar platform:** `PlatformAdmin`, `PlatformSession`, `PlatformSettings` (o.a. AI, §8), `ClubFeature`, `TermsAcceptance`, `PaymentLine`, `PlatformAudit`, `TermsVersion`. Zie bijlage B.

### 2.2 Uniekheid (e-mail, persoonsnummer, tokens)

| Veld | Nu | Fase 1 | Later |
|---|---|---|---|
| `Person.email` | globaal unique | **blijft globaal unique** (1 e-mailadres = 1 club). Geen index-wijziging nodig, dus echt additief. | Eventueel `Account` + `Membership` zodat één persoon bij meerdere clubs kan (ouder met kinderen bij 2 clubs). |
| `Person.personNumber` | globaal unique | wordt `@@unique([clubId, personNumber])` (nieuwe unieke index; oude vervalt na verificatie) | — |
| Team-/dienstregel-namen e.d. | unique per tabel | `@@unique([clubId, …])` waar nodig | — |
| Tokens (sessie, agenda-feed, uitnodiging, wachtwoordreset) | globaal random | blijft globaal unique; token → club via de rij zelf | — |

### 2.3 Hoe weet een request bij welke club hij hoort?

- **Nooit uit client-input** (geen `clubId` in body/query dat vertrouwd wordt).
- Ingelogde gebruiker: sessietoken → `Session` → `Person.clubId` → `clubId` in request-context.
- Inloggen: gebruiker kiest/heeft de club via **clubcode (slug) in de URL** (`/c/vvlekkerkerk`) of eigen (sub)domein. Fase 1 = pad-prefix (werkt op elke hosting, ook gratis Render); (sub)domein per club kan later zonder datamodel-wijziging (`Club.customDomain`).
- Publieke endpoints (agenda-ICS, uitnodiging, wachtwoordreset): club volgt uit het token.
- Platformportal (`/platform/*`): aparte login, geen clubcontext.

### 2.4 Andere plekken die per club moeten worden

- **Cron/achtergrondtaken** (herinneringen, auditretentie, Sportlink-nachtsync, mail-queue) lopen nu globaal: omzetten naar *"voor elke actieve club, binnen die club-context"*. Eén falende club mag de rest niet blokkeren.
- **Module-niveau variabelen in de backend** (bijv. de KNVB-teamnaam/clubnaam-logica uit #85, mail-merkgegevens `MAIL_BRAND`, vaste app-URL): moeten per club uit `Club`/`ClubSettings` komen.
- **Mail** (`mailLayout`): logo, clubnaam, kleuren en afzendernaam per club; SMTP per club (`MailSettings`) of platform-fallback (zie vraag 6).
- **PDF's** (rooster): clubnaam + logo + hoofdkleur per club.
- **Uploads/logo's**: in de database (zie §1).
- **Seed/demo**: per club.
- **Ruwe SQL**: er zijn ~8 `$queryRaw/$executeRaw`-aanroepen. Elke ruwe query krijgt expliciet `WHERE clubId = ?` en een code-review-regel/lint dat nieuwe ruwe SQL niet zonder clubId kan.

---

## 3. Migratie bestaande VVL-data naar club 1

Principe: **expand → backfill → afdwingen**, in kleine, herhaalbare (idempotente) stappen. Geen `prisma db push`.

1. **Back-up** van de productiedatabase vóór de migratie (op Render: disk-snapshot of kopie van het SQLite-bestand/`pg_dump`).
2. **Migratie 1 (additief, SQL)**
   - `CREATE TABLE Club …` en `INSERT … (id=1, naam='VV Lekkerkerk', slug='vvlekkerkerk', status='ACTIVE', pakket='PRO', …)` met `INSERT OR IGNORE`/`ON CONFLICT DO NOTHING`.
   - Per tabel: `ALTER TABLE <t> ADD COLUMN clubId INTEGER NOT NULL DEFAULT 1` (SQLite en Postgres ondersteunen dit zonder tabel-rebuild; **alle bestaande rijen worden automatisch club 1** zonder aparte UPDATE).
   - `CREATE INDEX IF NOT EXISTS <t>_clubId_idx ON <t>(clubId)`.
   - `ClubSettings`/`MailSettings`: `clubId` toevoegen (=1) + unieke index.
   - Nieuwe platformtabellen aanmaken (PlatformAdmin, ClubFeature, PaymentLine, …). Seed-rijen: alle features voor club 1 ingeschakeld (zie §10).
   - Opmerking SQLite: een echte foreign key kan niet via `ALTER ADD COLUMN`; de integriteit wordt afgedwongen in de applicatie (Prisma-extension, §4) en gecontroleerd door een test. Bij een latere overstap naar Postgres worden FK's toegevoegd.
3. **Applicatiecode deployen** die `clubId` gebruikt. Oude code negeert de nieuwe kolommen gewoon, dus **terugrollen = vorige versie deployen** (kolommen blijven onschadelijk staan).
4. **Verificatie-script** (draait in CI én na productiemigratie): rijtellingen per tabel vóór/na gelijk; `SELECT COUNT(*) WHERE clubId IS NULL OR clubId <> 1` = 0 op alle tabellen; steekproef: rooster/inschrijvingen van 3 weken identiek; inloggen met bestaande accounts werkt.
5. **Afdwingen (latere migratie, apart)**: DEFAULT 1 verwijderen zodat vergeten `clubId`'s hard falen; nieuwe unieke indexen `(clubId, personNumber)` etc. activeren en oude globale index verwijderen. Pas ná een periode zonder issues.
6. **Eerst op een kopie van de echte productie-DB** testen en dat als vaste stap in de release-checklist.

Bestaande VVL-gebruikers merken niets, behalve dat de login-URL een clubcode krijgt (de oude URL blijft redirecten naar `/c/vvlekkerkerk`).

---

## 4. Tenant-isolatie en isolatietests

### 4.1 Technische borging (defense in depth)

1. **Request-context** met `AsyncLocalStorage`: auth-middleware zet `{ clubId, personId, role }` één keer; geen handler hoeft clubId zelf door te geven.
2. **Gescopete Prisma-client** (`prisma.$extends`): voor elk club-model wordt `clubId` **automatisch toegevoegd** aan `where` (find/update/delete/count/aggregate) en aan `data` (create). Zonder context → fout (fail closed). Updates/deletes op `id` worden `where: { id, clubId }`, zodat een id van een andere club "niet gevonden" geeft (404, geen 403, om bestaan niet te verraden).
3. **Expliciete uitzonderingenlijst**: modellen zonder `clubId` staan in een allowlist (platformtabellen). Een test faalt als een nieuw model niet in `SCOPED_MODELS` óf in de allowlist staat (voorkomt dat iemand `clubId` vergeet).
4. **Aparte, bewust benoemde `prismaPlatform`-client** (ongescoped) die alleen in platformcode, login-lookup en migratiescripts geïmporteerd mag worden (lint-regel `no-restricted-imports`).
5. **Ruwe SQL**: verbod zonder `clubId` (lint + review, zie §2.4).
6. **Feature-gating server-side** (`requireFeature('toernooi')`), niet alleen in het menu.

### 4.2 Isolatietests (verplicht in CI)

- **Fixture**: club A en club B, elk met admin, coördinator, vrijwilliger, teams, wedstrijden, diensten, inschrijvingen, toernooi, scheids, mailinstellingen, Sportlink-config.
- **Route-sweep**: een test loopt alle Express-routes met `:id`-parameters af en vraagt met een token van club A de id's van club B op → **verwacht 404** (lezen), en 404/geen wijziging bij PUT/PATCH/DELETE. Nieuwe routes worden automatisch meegenomen (routes registreren zichzelf in een lijst; test faalt op niet-geclassificeerde route).
- **Lijst-endpoints**: GET-lijsten van club A bevatten geen enkele rij van club B (controle op `clubId` van elke teruggegeven rij).
- **Schrijven**: aanmaken met meegestuurd vreemd `clubId` in de body wordt genegeerd.
- **Sessies/tokens**: sessietoken van A werkt niet op `/c/B/...`; agenda-feed-token geeft alleen eigen club; uitnodigings-/resettoken kan geen account in andere club maken.
- **Uniekheid**: zelfde persoonsnummer/teamnaam in beide clubs mag; e-mail dubbel over clubs wordt (fase 1) netjes geweigerd.
- **Achtergrondtaken**: sync/herinnering voor club A raakt niets van B; falen in A laat B doorlopen.
- **Mails**: mail voor club A gebruikt logo/kleuren/afzender van A (gemockt transport).
- **Platform**: ClubAdmin kan `/platform/*` niet bereiken; SuperAdmin-token werkt niet in clubroutes (en andersom).
- **Features**: club zonder `toernooi` krijgt 404 op toernooi-API, ook met geldige admin.
- **Schema-lint-test** (zie 4.1 punt 3).
- **AI**: club zonder AI-feature krijgt 404/403 op AI-endpoints; sleutel verschijnt nergens in club-API-antwoorden of logs (§8).

Bestaande test-suite moet ongewijzigd groen blijven voor club 1 (de huidige baseline met 10 bekende datum-gerelateerde failures wordt in fase 0 eerst gerepareerd of expliciet gemarkeerd).

---

## 5. Rollen

| Rol | Niveau | Beschrijving |
|---|---|---|
| **SuperAdmin** (nieuw) | Platform, los van clubs | Dennis en Cheryl. Eigen account in `PlatformAdmin`, eigen login (`/platform`), eigen sessies. Maakt clubs aan, beheert features/pakketten, betalingen en AI-instellingen. Geen lid van een club en ziet standaard **geen persoonsgegevens** van clubleden. |
| **ClubAdmin** | Club | = de **huidige `Admin`**. In de database blijft de waarde `Admin` staan (geen datamigratie); in de UI heet hij ClubAdmin. Beheert eigen club, huisstijl, Features-pagina. |
| Overige rollen | Club | **Ongewijzigd** (Barcommissie, Teamcoördinator, Vrijwilliger, …). |

Aandachtspunten:

- **Aparte tabel/login voor SuperAdmin** (geen extra waarde in `Person.role`): voorkomt dat een clubmanipulatie ooit platformrechten oplevert, en past bij "los van clubs". 2FA (TOTP) voor SuperAdmin als aanbevolen eis (fase 2 of 7).
- **Support-toegang** ("meekijken" in een club): niet in fase 1. Als het nodig is: expliciete, tijdelijke "support-modus" per club met ClubAdmin-toestemming en volledige audit.
- Alle SuperAdmin-acties komen in `PlatformAudit` (wie, wat, welke club, wanneer).
- Rol-matrix in `roles.js` krijgt een tweede, aparte platform-check; clubrollen veranderen niet.

---

## 6. SuperAdmin-portal

Menu: **Dashboard · Clubs · Club aanmaken · Betalingen · Platforminstellingen (AI, voorwaarden, prijzen) · Audit**.

### 6.0 Dashboard met clubtegels (mockup 6)

Startpagina van de SuperAdmin: bovenaan KPI's (actieve clubs, MRR excl. btw, openstaand) en een **waarschuwingenbalk** (achterstand > 2 maanden, Sportlink faalt, inactieve club). Daaronder per club een **tegel** (grid) met groot clublogo en de clubkleur als accentrand, status actief/inactief, pakket + extra's, maandbedrag, laatste activiteit, Sportlink-status (OK / laatste sync / fout), achterstand (bedrag + aantal maanden) en gebruik (leden, % diensten ingevuld). Tegels met een probleem krijgen een rode melding; filter op "Aandacht nodig".

### 6.1 Clubs-overzicht (mockup 1)

Tabel: club (logo, naam, slug), status (actief / in opzegtermijn / gepauzeerd), **pakket** (Basis/Pro), actieve **features** (Toernooi, Scheidsrechters, Sportlink, AI), **maandbedrag excl. btw**, **betaalstatus** huidige maand (betaald/open/te laat), aantal gebruikers. Acties: details, features aanpassen, betaling afvinken, club pauzeren.

### 6.2 Club aanmaken (mockup 2) → zie §7

### 6.3 Features per club aan/uit

Per club een matrix: pakket (Basis/Pro), modules (Toernooi, Scheidsrechters indien module), **AI-functie aan/uit** (§8), Sportlink (alleen met Pro), extra diensttypes. SuperAdmin kan overrulen (bijv. proefperiode, gratis kennismaking, "vriendenprijs"). Elke wijziging: audit + effect op volgende betaalregel (§6.4).

### 6.4 Betalingsoverzicht (mockup 4)

- **Per club per maand één regel**: periode (`2027-01`), omschrijving (pakket + modules), **bedrag excl. btw**, status **Open / Betaald**, betaaldatum, notitie.
- **Handmatig afvinken** (checkbox/knop "Markeer als betaald", ook ongedaan te maken, met wie/wanneer in audit).
- **Totalen**: ontvangen vs. openstaand, voor de gekozen maand en cumulatief/jaar; filter op club en status; export (CSV).
- Regels worden **automatisch gegenereerd op de 1e van de maand** voor elke actieve club uit de dan geldende features (momentopname van prijzen in de regel, zodat latere prijswijzigingen oude regels niet veranderen). Handmatig corrigeren/toevoegen kan.
- Geen online betaling/facturatie-integratie in deze opzet (bewust klein; later bijv. Mollie/Moneybird, zie vraag 8). Bedragen worden **excl. btw** getoond; een optionele kolom "incl. 21% btw" kan erbij.

---

## 7. Club aanmaken, inclusief huisstijl

*(Aanvulling: huisstijl is onderdeel van "Club aanmaken", geen latere fase. De ClubAdmin kan het daarna zelf aanpassen.)*

Eén formulier in drie blokken (mockup 2):

**A. Clubgegevens** — naam, slug/clubcode (uniek, controle op beschikbaarheid), plaats, contact-e-mail/telefoon, seizoenstart-maand (default 8), pakket bij start (Basis/Pro/proef), startdatum.

**B. Huisstijl** — direct bij aanmaken:

- **Logo uploaden**: PNG/JPG/SVG, max 1 MB (server verkleint naar max 512 px en slaat op in de DB). **SVG wordt gesaneerd** (scripts/externe verwijzingen verwijderd) of naar PNG omgezet; MIME en magic-bytes gecontroleerd.
- **3 kleuren** (kleurkiezer + hex-veld):
  1. **Hoofdkleur** (header, primaire knoppen),
  2. **Accent** (links, highlights, secundaire knoppen),
  3. **Achtergrond/tekst** — de achtergrondkleur van de app; de **tekstkleur wordt automatisch afgeleid** (donker of licht, afhankelijk van contrast). *Te bevestigen: bedoelt Dennis hier één achtergrondkleur met automatische tekstkleur, of twee aparte kleuren? (vraag 5)*
- **Live voorbeeld** (naast het formulier): minivoorbeeld van header met logo, een knop, een link/accent, een kaart met tekst en een dienst-chip, direct bijgewerkt bij elke wijziging; plus een voorbeeld van de e-mailkop.
- **Leesbaarheidscheck** (WCAG-contrastratio, live):
  - tekst op achtergrond ≥ **4,5 : 1**;
  - witte of zwarte tekst op **hoofdkleur** (knoppen/header) ≥ **4,5 : 1** — er wordt automatisch de beste van wit/zwart gekozen; als beide onder 4,5 vallen → waarschuwing;
  - **accent op achtergrond** ≥ **3 : 1** (UI-elementen) en bij linktekst 4,5 : 1;
  - Status per regel: groen (voldoende), oranje (waarschuwing, opslaan mag), rood (onder 3 : 1 → opslaan geblokkeerd tot gecorrigeerd of "toch gebruiken" met bevestiging door SuperAdmin).
  - Knop "Stel een leesbare variant voor" past de kleur minimaal aan (zelfde tint, helderheid bijgesteld).
- Zonder upload/kleuren: neutrale standaardhuisstijl van Vliegende Dienst.

**C. Eerste ClubAdmin** — naam + e-mailadres (verplicht). Bij opslaan:

1. `Club` + `ClubSettings` + standaardinstellingen worden aangemaakt (transactie).
2. Eerste `Person` met rol `Admin` (ClubAdmin) zonder wachtwoord.
3. **Uitnodigingsmail** naar de ClubAdmin (bestaande uitnodigings-/wachtwoord-instellen-flow, token 14 dagen geldig, opnieuw te versturen) in de huisstijl van de club met een link naar `/c/<slug>`. Mailtekst is bewerkbaar op platformniveau.
4. Features volgens gekozen pakket + eerste `PaymentLine` voor de lopende maand (of vanaf volgende maand, vraag 4).
5. Auditregel in `PlatformAudit`.

### Toepassen van huisstijl

- Opslag op `Club`: `logo` (blob) + `logoMime`, `colorPrimary`, `colorAccent`, `colorBg` (hex).
- In de frontend als **CSS-variabelen**: `--club-primary`, `--club-accent`, `--club-bg`, `--club-on-primary`, `--club-text`, afgeleid: `--club-primary-hover`, `--club-border` e.d. Eén endpoint `GET /api/club/theme.css` (cachebaar) en `GET /api/club/logo` (ook publiek voor het loginscherm via slug). Bestaande componenten gebruiken al CSS-variabelen en worden omgezet naar deze set.
- Verder doorgevoerd in: loginpagina, header/menu, favicon (afgeleid van logo), **e-mails** (logo + hoofdkleur), **rooster-PDF**, agenda-feed-naam.
- ClubAdmin kan logo/kleuren later aanpassen in *Beheer → Huisstijl* (zelfde component + live voorbeeld + leesbaarheidscheck). SuperAdmin kan altijd overrulen.

---

## 8. AI-instellingen op platformniveau

*(Aanvulling: de AI API-instellingen verhuizen van de clubadmin-instellingen naar de SuperAdmin.)*

**Wat verandert**

- De instellingen **API-key, provider, model** (en eventueel basis-URL/temperatuur/limieten) worden **platforminstellingen**: **één sleutel voor alle clubs**, beheerd door SuperAdmin in *Platforminstellingen → AI* (mockup 5).
- **ClubAdmin ziet geen AI API-instellingen meer** (geen velden, geen sleutel, ook niet gemaskeerd; de API geeft ze niet terug).
- Per club een **feature-schakelaar `ai`** (uit/aan, door SuperAdmin; beschikbaar in Features-pagina als toelichting "AI-functie: ingeschakeld door Vliegende Dienst"). Staat de feature uit → AI-knoppen/menu's verdwijnen en de AI-endpoints geven 404. ClubAdmin kan, binnen de clubs waar `ai` aan staat, eventueel de functie **voor de eigen club tijdelijk uit zetten** (gebruikersschakelaar, vergelijkbaar met de andere toggles in §10).

**Datamodel**

`PlatformSettings` (singleton): `aiProvider`, `aiModel`, `aiApiKeyEnc` (versleuteld at-rest met de bestaande AES-256-GCM-helper `lib/secrets.js` die nu al voor het SMTP-wachtwoord wordt gebruikt), `aiBaseUrl?`, `aiEnabledGlobal` (noodstop), `aiUpdatedAt/By`.
`ClubFeature(clubId, key='ai', enabled, …)` voor de per-club-schakelaar.
`AiUsage(clubId, periode, aantalAanroepen, tokensIn, tokensUit, kostenSchatting)` voor verbruik per club per maand.

**Veiligheid en kosten**

- De sleutel wordt **alleen server-side** gebruikt; nooit naar de frontend, logs, audit-details of club-API's; in het SuperAdmin-scherm alleen gemaskeerd (`sk-…a1b2`), met "vervang sleutel" en "test verbinding".
- **Kosten bij Dennis** (één sleutel): daarom **limiet per club** (aanroepen/tokens per maand, instelbaar door SuperAdmin, met standaardwaarde), rate-limit per gebruiker, en een **globale noodstop**. Verbruik per club zichtbaar in het SuperAdmin-overzicht (kolom "AI-gebruik").
- Prompts mogen alleen **gegevens van de eigen club** bevatten (dezelfde tenant-scoping als de rest); persoonsgegevens minimaliseren/pseudonimiseren voordat ze naar de AI-provider gaan. De AI-provider wordt **subverwerker** in de verwerkersovereenkomst (bijlage A) en op de lijst van subverwerkers gezet.
- Of AI onderdeel van Pro is of een los te prijzen module: zie vraag 7 (voorstel: opnemen in Pro, per club uit te zetten door SuperAdmin; geen extra prijsregel).

**Migratie van de bestaande sleutel (club 1 → platform)**

> Let op bij de repo-analyse: in `origin/master` (en in de andere remote branches) is **geen AI-instelling/AI-code gevonden** (alleen SMTP-, Sportlink- en seizoensinstellingen in `ClubSettings`/`MailSettings`). De AI-instelling zit dus blijkbaar in een versie/branch die ik niet kan zien, of is nog niet gepusht. De migratie hieronder is daarom als procedure ontworpen en moet in fase 0 worden bevestigd tegen de echte locatie van de huidige velden (vraag 9).

1. **Inventariseren** waar de huidige sleutel staat (kolom in `ClubSettings`, losse tabel of omgevingsvariabele) en of hij al versleuteld is.
2. **Additieve migratie**: `PlatformSettings` aanmaken; de bestaande waarden van club 1 (provider, model, sleutel) **kopiëren** (niet verplaatsen) naar `PlatformSettings` — de sleutel blijft versleuteld en wordt *niet* in logs/SQL-uitvoer getoond; als de bron platte tekst is wordt hij tijdens het kopiëren versleuteld met `lib/secrets.js`.
3. `ClubFeature(club 1, 'ai')` = aan (VVL behoudt de functie).
4. **Code-omschakeling**: AI-code leest sleutel/provider/model uit `PlatformSettings`; ClubAdmin-UI en -API-velden worden verwijderd (API geeft ze niet meer terug en negeert ze bij PUT).
5. **Pas in een latere migratie** de oude clubvelden leegmaken/verwijderen (na verificatie: AI werkt voor VVL via platformsleutel; test "test verbinding" in SuperAdmin-scherm). Tot dan is terugrollen veilig.
6. Als de sleutel een **eigen sleutel van VVL** is (persoonlijke/gedeelde kosten): bevestigen dat Dennis die als platformsleutel wil gebruiken (kosten verschuiven dan naar het platform) en eventueel roteren na de migratie.
7. Tests: sleutel komt niet voor in enige club-API-respons; ClubAdmin PUT met `aiApiKey` wordt genegeerd; AI-aanroep gebruikt platformsleutel; feature uit → 404; limiet per club werkt.

---

## 9. Club Features-pagina (ClubAdmin)

Pagina *Beheer → Pakket & features* (mockup 3). Toont altijd **bedragen excl. btw**.

### 9.1 Wat de ClubAdmin ziet

1. **Eigen diensttypes**: lijst van de diensttypes van de club. Basis: **Bardienst** en **Keukendienst** (nu hard in de code als `ServiceType` BAR/KITCHEN). Pro: **extra diensttypes** zelf toevoegen (bijv. Kantine, Wedstrijdtafel, Terreindienst, Scheidsrechter — met naam, icoon, kleur, dagdelen). Dit vereist dat het enum een tabel `DutyType` wordt (fase 6, risicovol).
2. **Pakketten en extra's** (voorstel, **prijzen per club per maand, excl. btw**):

| Onderdeel | Prijs / maand excl. btw | Inhoud |
|---|---|---|
| **Basis** | **€ 30,00** | Planning, inschrijven, ruilen, mails, agenda-feed, diensttypes Bar + Keuken |
| **Pro** | **€ 37,50** (i.p.v. Basis, dus +€ 7,50) | Alles van Basis **+ Sportlink-koppeling + meer diensttypes** (+ voorstel: Scheidsrechters en AI-functie) |
| **Toernooi** (module) | **+ € 3,00** | Toernooi-beheer (velden, poules, wedstrijden) |
| **Scheidsrechters** | voorstel: **inbegrepen in Pro**; alternatief: losse module **+ € 3,00** voor Basis | Scheidsrechter-indeling en -ruilen |
| **AI-functie** | voorstel: inbegrepen in Pro (zie §8, vraag 7) | Wordt door SuperAdmin ingeschakeld; geen instellingen voor de ClubAdmin |

   Voorbeeld: Basis + Toernooi = € 33,00; Pro + Toernooi = € 40,50 (excl. btw). Prijzen staan in een platformtabel (`PriceList`, versie + ingangsdatum), niet hard in de code.
3. **Aan/uit per extra**, met direct de maandprijs-wijziging zichtbaar ("Nieuw maandbedrag: € 40,50 excl. btw, ingaand per …").
4. **Akkoord-checkbox** op de voorwaarden: *"Ik ga namens [club] akkoord met de voorwaarden van Vliegende Dienst en het nieuwe maandbedrag"*, met link naar de actuele voorwaarden (bijlage A) en verwerkersovereenkomst. **Zonder vinkje kan niets betaalds worden aangezet.**
   - **Vastlegging**: `TermsAcceptance` (club, **wie** = persoon + naam + e-mail, **wanneer** = tijdstip, IP/user-agent, voorwaardenversie, pakket/prijsmomentopname). Onveranderbaar (append-only), zichtbaar voor SuperAdmin en ClubAdmin (historie).
   - Nieuwe versie voorwaarden of prijsverhoging → opnieuw akkoord vereist voor volgende wijziging (met aankondiging per mail; zie bijlage A, wijzigingsclausule).
5. **Pro alleen aan met geldig Sportlink Client ID**: bij het activeren van Pro (en bij bewerken) vraagt de pagina om het **Sportlink Client ID** en valideert die **live** tegen de Sportlink Club.Dataservice (een ongeldig ID levert een afwijzing op; de eerste testaanroep staat al in de #85-integratie). Pas bij een geldige respons wordt Pro opgeslagen. Het ID wordt (zoals in #85) versleuteld/afgeschermd opgeslagen. Bij later ongeldig worden (sync faalt): melding aan ClubAdmin + SuperAdmin; geen automatische downgrade (vraag 4).
6. **Opzeggen**: "Contract opzeggen" (maandelijks): zet `cancelAt` = einde lopende maand; alles blijft werken tot die datum; daarna alleen-lezen/gedeactiveerd en gegevens worden na bewaartermijn verwijderd of op verzoek geëxporteerd (bijlage A). Heropenen kan tot de einddatum.

### 9.2 Wat de ClubAdmin níet ziet

AI API-instellingen (§8), prijzenlijst-beheer, andere clubs.

### 9.3 Wijzigingsregels (voorstel)

- Upgrade (Basis → Pro, module erbij): **direct actief**, volledige maand gerekend of pro rata (vraag 4).
- Downgrade/module uit: **per eerstvolgende 1e van de maand**.
- Elke wijziging: `ClubFeature`-rij, `TermsAcceptance`, audit (club + platform), mail naar ClubAdmin ter bevestiging.

---

## 10. Mapping bestaande feature-toggles

Nu: `ClubSettings`-booleans, server-side afgedwongen (uit = geen menu, geen route, API 404): `tournamentsEnabled`, `refereesEnabled`, `calendarEnabled`, en (PR #85) `sportlinkEnabled` + `sportlinkClientId`.

**Twee lagen** (nieuw):

1. **Recht (entitlement)** — `ClubFeature(clubId, key, enabled)`: mag de club de feature gebruiken (pakket/betaling). Alleen SuperAdmin (of ClubAdmin via Features-pagina, binnen akkoord + prijsregels) kan dit wijzigen.
2. **Schakelaar** — bestaande `ClubSettings`-boolean: gebruikt de club hem nu (ClubAdmin, zoals nu in Beheer).

**Effectief = recht én schakelaar**, via één helper `featureEnabled(clubId, key)` en middleware `requireFeature(key)`. Bestaande checks in routes/frontend (`tournamentsEnabled`, …) worden vervangen door deze helper, waardoor het bestaande gedrag (404/verborgen menu) behouden blijft.

| Bestaande toggle | Nieuwe feature-key | Pakket | Opmerking |
|---|---|---|---|
| `tournamentsEnabled` | `toernooi` | Module, +€ 3 | Recht via Features-pagina; schakelaar blijft in Beheer |
| `refereesEnabled` | `scheidsrechters` | Pro (voorstel) of module | Zie vraag 3 |
| `calendarEnabled` | `agenda` | Basis (inbegrepen) | Altijd recht; schakelaar blijft |
| `sportlinkEnabled` + `sportlinkClientId` | `sportlink` | Pro | Recht alleen met geldig Client ID (§9); `sportlinkEnabled` blijft de schakelaar, Client ID blijft in de clubinstellingen |
| *(nieuw)* | `diensttypes_extra` | Pro | Eigen `DutyType`'s (fase 6) |
| *(nieuw)* | `ai` | Pro (voorstel) | Door SuperAdmin; instellingen platformniveau (§8) |

**Migratie**: voor club 1 (VVL) worden alle rechten aangezet (huidige situatie blijft werken); schakelaars behouden hun huidige waarde. Of VVL een gratis/gereduceerd tarief krijgt, is een zakelijke keuze (vraag 2).

---

## 11. Stappenplan in fasen

Inschatting = **netto ontwikkeldagen** (ruw, ±30–40 %), inclusief tests. Elke fase is los mergebaar naar `vliegende-dienst`; `master` van VVL blijft ongemoeid tot Dennis anders beslist.

| Fase | Inhoud | Dagen | Risico |
|---|---|---|---|
| **0. Fundament** | #85 mergen; branch bijwerken; baseline-tests repareren; hostingbesluit (§1); inventarisatie AI-instelling; prijslijst vastleggen | 2–3 | Laag |
| **1. Multi-tenant kern** | `Club`, `clubId` op alle tabellen (migratie §3), ALS-context, gescopete Prisma-client, singletons → per club, cron per club, ruwe SQL nalopen, isolatietests (§4), verificatiescript | 10–15 | **Hoog** (veel routes; vergeten scope = datalek) |
| **2. SuperAdmin-portal basis + club aanmaken** | `PlatformAdmin` + login, clubs-overzicht, **club aanmaken incl. logo, 3 kleuren, live voorbeeld, leesbaarheidscheck, eerste ClubAdmin + uitnodigingsmail**, huisstijl als CSS-variabelen in de app | 6–8 | Middel (upload-veiligheid, contrastlogica) |
| **3. Features & pakketten + Features-pagina** | `ClubFeature`, `PriceList`, twee-lagen-toggles (§10), Features-pagina, akkoord-vastlegging, Sportlink Client ID-validatie, opzeggen | 6–8 | Middel |
| **4. Platforminstellingen & AI** | `PlatformSettings` (AI-key versleuteld), SuperAdmin-scherm, AI-feature per club, gebruik/limiet per club, **migratie bestaande sleutel**, ClubAdmin-velden weg | 3–4 | Middel (kosten, geheimen, onbekende huidige locatie) |
| **5. Betalingsoverzicht** | `PaymentLine`, maandgeneratie, afvinken, totalen, CSV | 3–4 | Laag |
| **6. Huisstijl doorvoeren** | Huisstijl in e-mails, PDF, favicon, ClubAdmin-bewerkpagina | 3–4 | Laag |
| **7. Eigen diensttypes (Pro)** | Enum `ServiceType` → tabel `DutyType` (22 bestanden verwijzen naar BAR/KITCHEN), planning-, rooster-, PDF-logica generiek | 8–10 | **Hoog** (kernlogica) |
| **8. Pilot en hardening** | Tweede club onboarden, back-up/herstel-oefening, monitoring, 2FA SuperAdmin, privacy-review, voorwaarden/AVG juridisch laten nalopen | 4–6 | Middel |
| **Totaal** | | **ca. 45–62 dagen** | |

Een bruikbare **eerste oplevering (MVP voor club 2)** is fase 0–3 + 5 (± 28–40 dagen), met diensttypes uitgesteld (Basis = Bar + Keuken) en AI desgewenst nog uit.

### Risico's

| # | Risico | Maatregel |
|---|---|---|
| R1 | **Hosting:** gratis Render = vluchtig bestandssysteem + Postgres 30 dagen + slaapstand | Alleen als demo; echte clubs → betaalde service met disk of managed Postgres; logo's in DB; back-ups |
| R2 | **Datalek tussen clubs** door vergeten `clubId` | Gescopete client + fail closed + route-sweep-test + schema-lint (§4) |
| R3 | **Migratie productie-VVL** gaat fout | Back-up, additief, test op kopie, verificatiescript, terugrol = vorige versie |
| R4 | Enum → `DutyType` raakt kernlogica | Aparte fase, feature-flag, regressiesuite (Chantal-suite) eerst groen |
| R5 | **E-mail uniek globaal** beperkt gebruikers met 2 clubs | Bewust in fase 1; later Account/Membership |
| R6 | **AI-kosten** op één sleutel | Limiet per club, noodstop, verbruiksoverzicht, feature per club |
| R7 | **AVG/juridisch**: verwerker-rol, subverwerkers (hosting, mail, Sportlink, AI) | Verwerkersovereenkomst, juridische check vóór de eerste externe club |
| R8 | Sportlink: eigen Client ID per club, gebruikersvoorwaarden Sportlink | Per-club ID, validatie, uitzoeken of doorlevering is toegestaan |
| R9 | Mail-deliverability met veel clubs (afzenderdomein, SPF/DKIM) | Eigen SMTP per club óf platformdomein met club-naam als afzendernaam |
| R10 | Geplande taken draaien niet op slapende gratis service | Betaalde service of externe cron |
| R11 | Scope-creep (facturatie, betalingen, support-modus) | Bewust uit scope in deze opzet |

---

## 12. Open vragen voor Dennis

1. **Hosting**: blijft het bij de gratis Render-service met eigen database, of kies je voor betaalde Render (persistente disk of Postgres) zodra de eerste echte externe club erop komt? (Gratis = alleen demo.)
2. **VVL zelf**: krijgt VVLekkerkerk als eerste club gratis of een gereduceerd tarief, of gewoon Pro-prijs?
3. **Scheidsrechters**: binnen Pro, of losse module (+€ 3 voor Basis)? En kan Toernooi ook met Pro gecombineerd (ja, +€ 3)?
4. **Prijsregels**: upgrade direct (volledige maand/pro rata)? Downgrade per volgende maand? Wat bij een ongeldig geworden Sportlink-ID (waarschuwing + respijttermijn of terug naar Basis)?
5. **Huisstijl**: is "achtergrond/tekst" één achtergrondkleur met automatisch afgeleide tekstkleur, of twee aparte kleuren? Moet SuperAdmin kleuren met te lage contrast mogen forceren?
6. **Mail**: eigen SMTP per club (zoals nu) of één platform-afzender met clubnaam?
7. **AI**: wat doet de AI-functie precies, en zit hij in Pro of is het een betaalde module? Welke maandlimiet per club?
8. **Betalen**: voorlopig alleen handmatig afvinken? Facturen buiten het systeem (bijv. Moneybird)? Btw-regeling (21 % of KOR) voor weergave?
9. **AI-sleutel**: in `origin/master` en de andere remote branches staat geen AI-instelling. Waar staat de huidige AI API-instelling (branch/lokale versie/ander project)? Mag die sleutel de platformsleutel worden of wil je roteren?
10. **Inloggen**: pad-prefix per club (`/c/<slug>`) volstaat voor start, of wil je direct eigen (sub)domein per club?
11. **Één e-mailadres = één club** (fase 1) acceptabel?
12. **Juridisch**: wie laat voorwaarden + verwerkersovereenkomst controleren, en wie is contractpartij (Dennis privé, VOF/eenmanszaak met Cheryl)?
13. **Opzegtermijn en bewaartermijn**: einde maand opzegbaar; hoe lang bewaren we data na opzegging (voorstel 60 dagen, export op verzoek)?

---

## Bijlage A — concept-voorwaarden

> **Concept, geen juridisch advies.** Deze tekst is een startpunt en **moet door een jurist worden gecontroleerd** vóór gebruik met externe clubs, zeker de onderdelen over aansprakelijkheid en persoonsgegevens.

**1. Partijen en dienst** — [Naam aanbieder, KvK] ("Aanbieder") levert aan [Club] ("Klant") toegang tot Vliegende Dienst, een webapplicatie voor het plannen van vrijwilligersdiensten.

**2. Pakketten en prijzen** — Basis € 30,00, Pro € 37,50, Toernooi + € 3,00 per maand; alle bedragen **exclusief btw**. Actuele prijzen en inhoud staan op de Features-pagina.

**3. Looptijd en opzegging** — Maandelijks opzegbaar: opzegging gaat in per het einde van de lopende kalendermaand; geen minimale looptijd. Opzeggen kan in de app (*Pakket & features → Opzeggen*) of per e-mail.

**4. Betaling** — Per maand vooraf; betaaltermijn 14 dagen; bij te late betaling kan toegang worden beperkt na schriftelijke herinnering.

**5. Wijzigingen** — Prijswijzigingen of nieuwe voorwaarden worden minimaal 30 dagen vooraf aangekondigd; Klant kan binnen die termijn opzeggen; anders is opnieuw akkoord vereist.

**6. Gebruik** — Klant is verantwoordelijk voor de juistheid van de ingevoerde gegevens en voor het beheer van eigen gebruikers; ClubAdmin zorgt dat vrijwilligers op de hoogte zijn van de verwerking.

**7. Beschikbaarheid** — Redelijke inspanning, geen gegarandeerde beschikbaarheid (tenzij anders afgesproken); gepland onderhoud wordt zo mogelijk vooraf gemeld.

**8. Aansprakelijkheid** — Beperkt tot het bedrag van de laatste drie maandfacturen (jurist laten bepalen).

**9. Beëindiging en gegevens** — Na het einde: toegang tot export gedurende [60] dagen, daarna verwijdering van alle clubgegevens (en back-ups binnen [X] dagen), tenzij wettelijk anders.

**10. Persoonsgegevens (AVG)** — Klant is **verwerkingsverantwoordelijke**, Aanbieder **verwerker**. Een **verwerkersovereenkomst** (art. 28 AVG) is onderdeel van de overeenkomst en moet worden toegevoegd: onderwerp en duur, aard en doel, soorten gegevens (naam, e-mail, telefoon, teamlidmaatschap, beschikbaarheid; **mogelijk gegevens van minderjarigen**), beveiligingsmaatregelen (versleutelde verbinding, toegangscontrole, tenant-scheiding, audit-log, versleutelde geheimen), **subverwerkers** (hosting, e-mail, Sportlink-koppeling en — indien AI aan staat — de AI-provider, met mededeling en bezwaarmogelijkheid), meldplicht datalekken, medewerking aan rechten van betrokkenen, bewaar- en verwijdertermijnen, locatie van verwerking (EU/EER, anders passende waarborgen).

**11. Toepasselijk recht** — Nederlands recht; rechtbank [regio].

## Bijlage B — datamodel-schets

*(Illustratief, geen definitief schema; veldnamen Engels/Nederlands gemengd zoals in de huidige codebase.)*

```prisma
model Club {
  id            Int      @id @default(autoincrement())
  name          String
  slug          String   @unique          // clubcode in URL
  status        String   @default("ACTIVE") // ACTIVE | CANCELING | PAUSED | CLOSED
  plan          String   @default("BASIC")  // BASIC | PRO
  city          String   @default("")
  contactEmail  String   @default("")
  // Huisstijl (bij aanmaken, later aanpasbaar door ClubAdmin)
  logo          Bytes?                    // verkleind, max ~512 kB
  logoMime      String?
  colorPrimary  String   @default("#1f6f43")
  colorAccent   String   @default("#f0a202")
  colorBg       String   @default("#f7f7f2") // tekstkleur afgeleid
  customDomain  String?  @unique
  cancelAt      DateTime?
  createdAt     DateTime @default(now())
}

model ClubFeature {            // recht (entitlement)
  id Int @id @default(autoincrement())
  clubId Int
  key String                   // toernooi | scheidsrechters | agenda | sportlink | diensttypes_extra | ai
  enabled Boolean @default(false)
  since DateTime @default(now())
  changedBy String @default("")
  @@unique([clubId, key])
}

model PlatformAdmin { id Int @id @default(autoincrement()) email String @unique name String passwordHash String totpSecretEnc String? }
model PlatformSession { token String @id adminId Int expiresAt DateTime }

model PlatformSettings {       // singleton (id=1)
  id Int @id @default(1)
  aiProvider String @default("")
  aiModel String @default("")
  aiApiKeyEnc String @default("")   // AES-256-GCM via lib/secrets.js
  aiBaseUrl String @default("")
  aiEnabledGlobal Boolean @default(true)
  aiDefaultMonthlyLimit Int @default(500)
  updatedAt DateTime @updatedAt
  updatedBy String @default("")
}
model AiUsage { id Int @id @default(autoincrement()) clubId Int period String calls Int @default(0) tokensIn Int @default(0) tokensOut Int @default(0) @@unique([clubId, period]) }

model PriceList { id Int @id @default(autoincrement()) key String amountCents Int validFrom DateTime }

model TermsVersion { id Int @id @default(autoincrement()) version String publishedAt DateTime url String }
model TermsAcceptance {        // append-only
  id Int @id @default(autoincrement())
  clubId Int
  personId Int
  personName String
  personEmail String
  acceptedAt DateTime @default(now())
  termsVersion String
  planSnapshot String          // JSON: pakket, modules, bedragen
  ip String @default("")
  userAgent String @default("")
}

model PaymentLine {
  id Int @id @default(autoincrement())
  clubId Int
  period String                // "2027-01"
  description String
  amountCents Int              // excl. btw
  status String @default("OPEN") // OPEN | PAID
  paidAt DateTime?
  markedBy String @default("")
  note String @default("")
  @@unique([clubId, period])
}

model PlatformAudit { id Int @id @default(autoincrement()) adminId Int clubId Int? action String detail String createdAt DateTime @default(now()) }
```

## Bijlage C — mockups

Gemaakt in dezelfde stijl als de bestaande mockups (`clubplanning-mockups`), met de naam **Vliegende Dienst**. Bronbestanden (HTML) staan naast de PNG's in `docs/mockups-vliegende-dienst/`.

| # | Mockup | Bestand |
|---|---|---|
| 1 | SuperAdmin — clubs-overzicht (pakket, features incl. AI, maandbedrag, betaalstatus) | `png/1-clubs-overzicht.png` |
| 2 | SuperAdmin — club aanmaken (clubgegevens, **logo + 3 kleuren + live voorbeeld + leesbaarheidscheck**, eerste ClubAdmin) | `png/2-club-aanmaken.png` |
| 3 | ClubAdmin — Pakket & features (diensttypes, Basis/Pro/Toernooi/Scheidsrechters, bedragen excl. btw, akkoord, Sportlink Client ID) — **zonder AI API-instellingen** | `png/3-club-features.png` |
| 4 | SuperAdmin — betalingsoverzicht (ontvangen vs. openstaand, afvinken) | `png/4-betalingen.png` |
| 5 | SuperAdmin — platforminstellingen: AI (provider/model/sleutel gemaskeerd, test, limiet per club, AI per club aan/uit) | `png/5-platform-ai.png` |
| 6 | SuperAdmin — dashboard met clubs als tegels (logo + clubkleur, pakket, Sportlink-status, achterstand, gebruik; KPI's en waarschuwingenbalk) | `png/6-dashboard-tegels.png` |
| – | Overzicht van alle mockups | `png/overzicht.png` |

![Overzicht](mockups-vliegende-dienst/png/overzicht.png)
