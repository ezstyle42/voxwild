# Voxwild

Voxwild is een desktopapplicatie (Windows, macOS en Linux) die audio transcribeert, **letterlijk 1:1** of in een **opgegeven opmaak**. De belangrijkste opmaak is **Notulen**: agendapunten punt voor punt, met een besluitenlijst en een actiepuntenlijst.

Spraak-naar-tekst en het opmaken lopen via de API van **Mistral**: Voxtral voor transcriptie en een Mistral-taalmodel voor notulen en samenvattingen.

## Functies

- **Uploaden**: sleep MP3, WAV, M4A, OGG, FLAC of WEBM in het venster, of klik om te bladeren. Lange bestanden worden automatisch in delen verwerkt.
- **Video-opnames (bijv. Teams)**: MP4-, M4V- en MOV-bestanden worden geaccepteerd. Voxwild leest alleen het audiospoor (AAC) uit het bestand; het beeld wordt overgeslagen en niet in het geheugen geladen. Een video-opname van een uur is zo in ongeveer 15 seconden klaar voor transcriptie. Gewone en gefragmenteerde MP4's worden allebei ondersteund.
- **Live opnemen**: neem met de microfoon op. De tekst verschijnt per fragment terwijl je opneemt. Pauzeren en hervatten kan.
- **Letterlijk 1:1-transcript** met tijdstempels en sprekerherkenning. Klik op een sprekernaam om die te wijzigen. Klik op een tijdstempel om de audio vanaf dat punt af te spelen. Je kunt de tekst direct corrigeren.
- **Opmaaksjablonen**:
  - **Notulen** (standaard): titel, datum, aanwezigen, de bespreking per agendapunt, een besluitenlijst en een actiepuntenlijst met eigenaar en deadline. Geef optioneel de agenda mee, dan volgt Voxwild die indeling.
  - Opgeschoond letterlijk, Interview V&A, Samenvatting + acties.
  - Eigen sjablonen maak en bewerk je in Instellingen → Sjablonen.
- **Exporteren** naar DOCX, PDF, Markdown, TXT, SRT (ondertitels) en JSON.
- **Instellingen** worden opgeslagen en bij de volgende sessie weer ingeladen:
  - Mistral API-sleutel (versleuteld opgeslagen via de beveiligde opslag van het besturingssysteem) en het API-adres
  - modellen (spraak-naar-tekst en taalmodel) en temperatuur
  - taal, sprekerherkenning, tijdstempels, woordenlijst (namen en vaktermen), microfoon, lengte van fragmenten
  - standaardsjabloon, automatisch opmaken en het standaard exportformaat
- **Geschiedenis**: transcripten worden lokaal bewaard en staan bij de volgende start weer onder *Bronnen*.

## Aan de slag

Vereist: [Node.js](https://nodejs.org) 20 of nieuwer.

```bash
npm install
npm run app          # bouwt de interface en start de desktopapp
```

Bij de eerste start opent Voxwild de instellingen. Plak daar je Mistral API-sleutel (aan te maken op <https://console.mistral.ai>) en klik op **Verbinding testen**.

### Ontwikkelen

```bash
npm run dev          # interface met hot reload op http://127.0.0.1:5180
npm run app:dev      # in een tweede terminal: de desktopapp tegen de dev-server
npm run smoke        # korte automatische test van de desktopapp
```

Zonder Electron draait de interface ook in een gewone browser (*Browservoorbeeld*). Instellingen staan dan in `localStorage`. Dat is bedoeld voor ontwerp en testen. Gebruik voor echt werk de desktopapp.

### Installatiebestanden bouwen

```bash
npm run dist:win     # Windows: installer (NSIS) + portable .exe
npm run dist:mac     # macOS: .dmg + .zip (bouwen op een Mac)
npm run dist:linux   # Linux: AppImage + .deb
```

De bestanden komen in `release/`. De GitHub Actions-workflow (`.github/workflows/build.yml`) bouwt bij elke push naar `main` voor alle drie de platforms. Bij een tag `v*` maakt hij automatisch een GitHub-release.

> De builds zijn niet ondertekend. Windows SmartScreen en macOS Gatekeeper tonen bij de eerste start een waarschuwing. Op macOS: rechtsklik op de app → Open.

## Waar staan de gegevens?

| Platform | Map |
| --- | --- |
| Windows | `%APPDATA%\Voxwild` |
| macOS | `~/Library/Application Support/Voxwild` |
| Linux | `~/.config/Voxwild` |

Daarin staan `settings.json` (instellingen, met de API-sleutel versleuteld) en `transcripts/` (je transcripten). Audio zelf wordt niet opgeslagen.

## Projectstructuur

```
electron/      hoofdproces (vensters, opslag, Mistral-aanroepen, export) en preload-bridge
shared/        Mistral HTTP-client (gedeeld door hoofdproces en browser)
src/           interface: main.js (app), settings-ui.js (instellingen), audio.js (opname/decoderen),
               transcribe.js (transcriptie + opmaak), export.js, templates.js (o.a. Notulen)
design/        de drie oorspronkelijke interface-ontwerpen (A, B, C)
```

## Bekende beperkingen

- Bij lange bestanden en live opnames wordt per fragment getranscribeerd. Sprekerlabels worden over fragmenten heen zo goed mogelijk gelijk gehouden, maar Voxtral kan dezelfde spreker in een volgend fragment een ander label geven. Hernoem sprekers daarom na afloop.
- Mistral kan het meesturen van een taal combineren met tijdstempels weigeren. Voxwild probeert het dan automatisch opnieuw zonder taalcode.
