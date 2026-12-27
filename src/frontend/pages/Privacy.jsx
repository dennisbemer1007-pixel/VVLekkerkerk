import { Link } from 'react-router-dom';

export default function Privacy() {
  return (
    <div className="min-h-screen bg-vvl-muted px-4 py-10">
      <div className="mx-auto max-w-2xl space-y-6">
        <header className="text-center">
          <img src="/logo.png" alt="V.V. Lekkerkerk" className="vvl-logo mx-auto mb-4 h-20 w-20 object-contain" />
          <h1 className="page-title">Privacy</h1>
          <p className="mt-2 text-sm text-gray-700">VVL Planning App — V.V. Lekkerkerk</p>
        </header>

        <article className="vvl-card space-y-3 text-sm text-gray-800">
          <p>
            <strong>Verwerkingsverantwoordelijke &amp; privacy-aanspreekpunt:</strong> het bestuur
            van V.V. Lekkerkerk. De app plant bar- en keukendiensten op basis van het gerechtvaardigd
            belang van de vereniging en de uitvoering van de vrijwilligersafspraak. Voor vragen over
            privacy of het uitoefenen van jouw AVG-rechten kun je contact opnemen met de
            barcommissie of het secretariaat/bestuur van V.V. Lekkerkerk (via de contactgegevens op{' '}
            <a
              href="https://www.vvlekkerkerk.nl"
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              vvlekkerkerk.nl
            </a>
            ).
          </p>
          <p>
            <strong>Welke gegevens:</strong> naam, persoonsnummer, optioneel e-mail en telefoon,
            pasfoto (alleen zichtbaar voor ingelogde gebruikers), team, rol, verplichting,
            vrijstelling, afwezigheden (beheer), inschrijvingen, ruilverzoeken, meldingen,
            no-shows en auditlogs. Inloggen gaat via e-mail en wachtwoord (sessietoken in je
            browser, geen trackingcookies).
          </p>
          <p>
            <strong>Jeugdleden en ouder/verzorger-koppeling:</strong> jeugdleden zonder eigen
            e-mailadres kunnen aan een ouder of verzorger worden gekoppeld. De ouder/verzorger
            beheert en ziet de diensten namens het kind vanuit het eigen account, zodat minderjarigen
            geen eigen inlog of e-mailadres nodig hebben.
          </p>
          <p>
            <strong>Bewaartermijnen:</strong> auditlogs worden automatisch na 24 maanden verwijderd.
            Contactgegevens, pasfoto, afwezigheden, meldingen, agendakoppeling en inloggegevens van
            gedeactiveerde accounts worden automatisch na 24 maanden gewist. Roosterhistorie (wie
            stond wanneer) blijft bewaard zodat verplichting en inhaal kloppen.
          </p>
          <p>
            <strong>Wie ziet wat:</strong> de clubbrede personenlijst is alleen voor barcommissie en
            admin. Barcommissie ziet e-mail en telefoon voluit; admin ziet die gegevens afgeschermd
            (bijv. d***@live.com, 06 **** 15). “Laatst ingelogd” is alleen voor admin.
            Teamcoördinatoren zien namen van hun teams. Vrijwilligers zien namen op het rooster, niet
            iemands e-mail, telefoon of no-show-overzicht.
          </p>
          <p>
            <strong>Subverwerkers, EU-verwerking &amp; verwerkersovereenkomst:</strong> productie
            draait bij hostingprovider Render in de EU-regio Frankfurt (Duitsland) op een persistente
            schijf — nooit op een gratis demo-omgeving die data wist bij slaapstand. E-mail wordt
            uitsluitend verstuurd via de door V.V. Lekkerkerk ingestelde SMTP-mailprovider (alleen
            als e-mail aanstaat: uitnodiging, bevestiging, herinnering 2 dagen vooraf en
            wachtwoordreset). Er is geen verkoop van gegevens en geen push of WhatsApp. Voor hosting
            en mail gelden de verwerkersvoorwaarden (DPA) van de leverancier; bij beheer of
            overdracht aan een externe partij wordt een verwerkersovereenkomst (art. 28 AVG) met
            V.V. Lekkerkerk vastgelegd.
          </p>
          <p>
            <strong>Jouw rechten (art. 15–20 AVG):</strong> inzage en overdraagbaarheid via
            Inschrijven → Gegevens downloaden (Excel of JSON, inclusief inschrijvingen, afwezigheden,
            meldingen en gekoppelde kinderen). Rectificatie via de barcommissie. Wissen of
            anonimiseren (art. 17 AVG): de barcommissie deactiveert het account en kan contactgegevens
            en pasfoto direct wissen en desgewenst je naam in historische roosters anonimiseren.
            Bezwaar of klacht: via het bestuur van V.V. Lekkerkerk of de Autoriteit
            Persoonsgegevens.
          </p>
        </article>

        <p className="text-center">
          <Link to="/login" className="vvl-btn-outline inline-flex text-xs">
            Naar inloggen
          </Link>
        </p>
      </div>
    </div>
  );
}
