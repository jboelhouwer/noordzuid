# Noord–Zuid Indoor

Fiets op je indoor trainer dwars door Nederland: van de Noordkaap in Groningen, via het Middelpunt van Nederland, naar het Drielandenpunt in Vaals. 382,7 kilometer, in zoveel etappes als je wilt. De app onthoudt waar je gebleven bent.

**[Open de app](https://jboelhouwer.github.io/noordzuid/)** · werkt in de browser, zonder account

![Fietsen over de Waal bij Nijmegen, met workout, vermogen, snelheid en voortgang in beeld](docs/nu.jpg)

## Wat kan het?

- **De weg voelen:** je trainer volgt de hellingen van de echte route, en de wind die er op dat moment staat.
- **Kijken naar nu en toen:** wissel tijdens het fietsen tussen de kaart van nu en historische kaarten uit 1815 tot 2016.
- **Workouts doen:** laad een `.zwo`, `.mrc` of `.erg`, of haal je geplande workouts op uit Intervals.icu. De trainer houdt het wattage vast terwijl je verder rijdt over de route.
- **Onderweg iets leren:** af en toe verschijnt er een rare plek, een leuk feitje of een bezienswaardigheid waar je langs komt.
- **Je rit bewaren:** download een FIT-bestand voor Strava, of stuur je rit naar Intervals.icu. Je krijgt er een plaatje van je etappe bij.
- **In 3D rijden:** met een eigen Google Maps-sleutel zie je de route in fotorealistische 3D.

| Dezelfde plek op de kaart van 1900 | Het plaatje na je rit |
| :---: | :---: |
| <img src="docs/toen.jpg" alt="Nijmegen en de Waal op een kaart uit 1900, met de route in paars" width="560"> | <img src="docs/etappe.png" alt="Kaart van Nederland met de gereden kilometers in paars en de cijfers van etappe 3" width="280"> |

*De ritten op deze afbeeldingen zijn gesimuleerd.*

## Wat heb je nodig?

- **Een slimme trainer** met Bluetooth die FTMS ondersteunt. Getest met een Wahoo Kickr Core.
- **Een hartslagband** met Bluetooth, als je die wilt gebruiken. Getest met een Polar H10.
- **Een browser met Web Bluetooth:**

| Browser | Werkt het? |
| --- | --- |
| Chrome of Edge op Android, Mac en Windows | Ja |
| Brave | Ja, na het aanzetten van *Web Bluetooth API* in `brave://flags` |
| Safari, Firefox en alle browsers op iPhone en iPad | Nee |

Geen trainer in de buurt? Zet in het menu **Simulatie zonder trainer** aan en rijd een stukje mee.

## Zo begin je

1. Sluit andere apps die met je trainer verbonden zijn.
2. Open de app en ga naar het menu rechtsboven.
3. Verbind bij **Apparaten** je trainer en je hartslagband.
4. Vul bij **Instellingen** je gewicht en FTP in.
5. Druk op **Start rit**.

Je kunt de app ook installeren vanuit de browser. Dan opent hij in een eigen venster.

## Je gegevens

Je ritten, voortgang, instellingen en sleutels staan alleen in je eigen browser. Er is geen server en geen account. Wis je de sitegegevens van je browser, dan ben je ze dus ook kwijt.

De app haalt wel kaarten, wind, foto's en het lettertype op bij andere diensten. Die zien welk stuk van de route je bekijkt en, zoals bij elke website, je IP-adres. Je eigen locatie vraagt de app niet op. Intervals.icu en de 3D-beelden van Google gebruikt hij alleen als je daar zelf een sleutel voor invult.

## Zelf draaien of aanpassen

Het is gewone HTML, CSS en JavaScript. Er is geen buildstap en er hoeft niets geïnstalleerd te worden:

```bash
git clone https://github.com/jboelhouwer/noordzuid.git
cd noordzuid
python3 -m http.server 8765
```

Open daarna `http://localhost:8765`. Online werkt Bluetooth alleen via https. GitHub Pages regelt dat vanzelf.

De route staat in `data/route.json` en de plekken onderweg in `data/poi.json`. Een andere route kan, maar een paar teksten en het etappeplaatje zijn voor deze route gemaakt.

| Bestand | Wat het doet |
| --- | --- |
| `js/app.js` | Scherm, rit en instellingen |
| `js/ble.js` | Verbinding met trainer en hartslagband |
| `js/physics.js`, `js/wind.js` | Snelheid, helling en wind |
| `js/maps.js`, `js/earth.js` | De kaarten van nu en toen, en 3D |
| `js/workout.js`, `js/wochart.js` | Workouts en de grafiek |
| `js/fit.js`, `js/card.js` | FIT-bestand en etappeplaatje |

## Met dank aan

- Kaart van nu: [OpenFreeMap](https://openfreemap.org), © [OpenMapTiles](https://www.openmaptiles.org), data van [OpenStreetMap](https://www.openstreetmap.org/copyright)
- Historische kaarten: [Kadaster Topotijdreis](https://www.topotijdreis.nl)
- Wind: [Open-Meteo](https://open-meteo.com)
- Plekken en feitjes: [Wikipedia](https://nl.wikipedia.org), [Wikidata](https://www.wikidata.org) en [PDOK](https://www.pdok.nl)
- Kaartsoftware: [MapLibre GL JS](https://maplibre.org), [Leaflet](https://leafletjs.com) en [Proj4js](http://proj4js.org)
- Route gepland met [Komoot](https://www.komoot.com)

Dit is een hobbyproject en hoort niet bij Wahoo, Polar, Strava, Intervals.icu of Google.

---

*In English: a browser app for riding across the Netherlands from north to south on a smart trainer, with live wind, historical maps and structured workouts. The interface is in Dutch.*
