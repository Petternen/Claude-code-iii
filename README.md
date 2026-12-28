# Bedre funn

Mobilapp som tar utgangspunkt i en annonse fra Finn, eBay eller Tise og finner tilsvarende annonser som er bedre.
Den søker på nytt i bakgrunnen og varsler på telefonen. Den bruker ingen KI-tjenester; all vurdering er faste regler i `worker/match.js`.

## Slik virker det

1. Kopier en annonselenke og trykk **Lim inn annonse**, eller bruk iPhone-snarveien fra Del-menyen (oppskrift i appens Innstillinger).
   Appen leser tittel, pris, bilde, tilstand og varemerke fra siden.
2. Velg hva «bedre» betyr for dette søket: lavere pris, bedre tilstand, trygg handel.
3. Appen viser treffene som slår annonsen, og varsler når det kommer nye.

| Kilde | Hvordan |
|---|---|
| eBay | Automatisk, via eBays offisielle Browse API. Kun fastpris og levering til Norge. |
| Finn | Ferdig søkelenke. Automatisk henting via Apify kan slås på per søk, se under. |
| Tise | Ferdig søkelenke. |

Finner du noe i Finn eller Tise, åpne søket i appen, lim inn lenken og velg **Sammenlign i dette søket**. Da rangeres annonsen sammen med resten.

### Nypris

Appen anslår nyprisen fra nye varer på eBay (median av minst tre, med frakt og anslått mva.).
[Prisjakts vilkår](https://www.prisjakt.no/information/brukervilkar) forbyr automatisk innhenting, og siden sperrer roboter. Appen åpner derfor søket der, og du skriver inn prisen. Den går foran anslaget.

### Biler

Bil-annonser søkes ikke på eBay, som mest har deler. Appen lager i stedet et Finn-søk filtrert på pris og årsmodell.

### Lesing av lenker

Appen henter bare den ene siden du limer inn eller deler, når du gjør det. Den følger ikke lenker videre og leser ingen søkesider.
eBay avviser slik lesing, så eBay-lenker krever API-nøkkelen.

### Om Finn

[FINNs robots.txt](https://www.finn.no/robots.txt) sier at innhenting er forbudt uten skriftlig tillatelse. Derfor er Finn via Apify av som standard.
Innhent samtykke fra FINN før du slår det på. Actoren oppgir ikke tilstand eller selgervurdering for torgannonser, så de feltene blir ofte «ukjent».

## Sett i drift (Cloudflare, gratisnivå)

```sh
npm install
npx wrangler login
npm run deploy
npx wrangler secret put APP_PASSWORD         # velg et langt passord
npx wrangler secret put EBAY_CLIENT_ID       # developer.ebay.com, produksjonsnøkler
npx wrangler secret put EBAY_CLIENT_SECRET
npx wrangler secret put APIFY_TOKEN          # valgfritt, console.apify.com/settings/integrations
```

Åpne adressen i Safari på iPhone, velg Del og **Legg til på Hjem-skjerm**, åpne appen derfra og slå på varsler i Innstillinger.

## Kostnad

Apify tar 0,0035 USD per treff på gratisnivået. Med 30 treff daglig blir ett søk rundt 3 USD i måneden.
Appen stopper Finn-søk når månedstaket i Innstillinger er nådd.

## Totalpris

Utenlandske priser regnes om med Norges Banks kurs. Mva., toll og gebyr er redigerbare anslag, ikke hentet fra Tolletaten. Kontroller før kjøp.

## Utvikling

Kopier `.dev.vars.example` til `.dev.vars`, og kjør `npm run dev` og `npm test`.
