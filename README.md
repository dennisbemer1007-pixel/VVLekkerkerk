# VVL Planning App

Vrijwilligersplanning voor bar- en keukendiensten bij **V.V. Lekkerkerk** (`https://planning.vvlekkerkerk.nl`).

## Belangrijkste documentatie
- **Overdracht & beheer (start hier):** [docs/OVERDRACHT.md](docs/OVERDRACHT.md)
- **Beveiliging, AVG & OWASP:** [docs/SECURITY.md](docs/SECURITY.md)
- **Gebruikershandleiding:** [docs/WERKBESCHRIJVING.md](docs/WERKBESCHRIJVING.md) · [docs/handleiding/README.md](docs/handleiding/README.md)
- **Functionele keuzes:** [docs/FO-KEUZES.md](docs/FO-KEUZES.md)
- **Demo & Render-notities:** [docs/DEMO.md](docs/DEMO.md) · [docs/RENDER-DEMO.md](docs/RENDER-DEMO.md)

## Tech stack
- **Backend:** Node.js (`>= 20`), Express 4, Prisma 6, SQLite
- **Frontend:** React 19, Vite 6, Tailwind CSS 3

## Lokaal starten

1. Installeer dependencies:
   ```bash
   npm ci
   ```
2. Maak een `.env` aan op basis van [`.env.example`](.env.example) en vul minimaal `DATABASE_URL`, `ADMIN_EMAIL` en een eigen `ADMIN_PASSWORD` in.
3. Genereer de Prisma-client (en initialiseer alleen lokaal een lege ontwikkeldatabase):
   ```bash
   npm run db:generate
   npm run db:push
   ```
   > **Let op:** gebruik `npm run db:push` uitsluitend voor een lokale ontwikkeldatabase, **nooit** op productie. Zie [docs/OVERDRACHT.md](docs/OVERDRACHT.md#4-database-migraties--harde-productieregels).
4. Start backend en frontend:
   ```bash
   npm run dev
   ```
   - Frontend: `http://localhost:5173`
   - Backend API: `http://localhost:3001`

## Testen, lint & build

```bash
npx eslint .                   # ESLint
node scripts/unit-checks.js    # Unit- en regressietests (ook: npm test)
npm run build                  # Productiebuild naar dist/
```

## Productie (Render)

Productie draait via `render.yaml` op Render Starter (regio Frankfurt, persistente schijf `/var/data`) met automatische deploy vanuit `master`.
- Startscript: `npm run start:render` (`scripts/render-start.js`) — maakt automatisch een back-up vóór additieve SQL-migraties.
- Health-check: `GET /api/health`
- Uitgeschakelde modules op live (geven `404`): Agenda-koppeling, Toernooien en Scheidsrechters.

Zie **[docs/OVERDRACHT.md](docs/OVERDRACHT.md)** voor het volledige beheer-, back-up-, herstel- en overdrachtsrunbook.
