// Default output templates. `prompt: null` means no LLM step (pure 1:1 transcript).
// Users can edit these and add their own in Instellingen → Sjablonen.

export const NOTULEN_PROMPT = `Je bent een ervaren, nauwkeurige notulist. Maak op basis van het transcript hieronder notulen in het Nederlands.

Gebruik exact deze structuur in Markdown:

# Notulen — {{titel}}

**Datum:** {{datum}}
**Aanwezigen:** {{aanwezigen}}

## Agenda en bespreking

Behandel elk agendapunt dat in de vergadering is langsgekomen, in de volgorde waarin het besproken is. Gebruik per agendapunt een kop "### <nummer>. <titel agendapunt>" met daaronder puntsgewijs (bullets) wat er besproken is: standpunten, argumenten, toelichtingen en conclusies. Kort en zakelijk, maar volledig.

## Besluitenlijst

Een Markdown-tabel met de kolommen: | Nr. | Besluit | Agendapunt |
Neem alleen besluiten op die daadwerkelijk genomen zijn. Zijn er geen besluiten, schrijf dan "Geen besluiten genomen."

## Actiepuntenlijst

Een Markdown-tabel met de kolommen: | Nr. | Actiepunt | Eigenaar | Deadline | Agendapunt |
Gebruik "n.n.b." als eigenaar of deadline niet genoemd zijn. Zijn er geen actiepunten, schrijf dan "Geen actiepunten."

Regels:
- Verzin niets; gebruik alleen informatie uit het transcript.
- Is er een agenda meegegeven, volg dan die indeling en nummering. Onderwerpen die niet op de agenda stonden komen onder een apart punt "Rondvraag / overige onderwerpen".
- Is er geen agenda meegegeven, leid de agendapunten dan af uit het gesprek.
- Gebruik sprekernamen als die bekend zijn; anders de sprekerlabels uit het transcript.`;

export const DEFAULT_TEMPLATES = [
  {
    id: 'notulen',
    name: 'Notulen',
    description: 'Agendapunten, besluitenlijst en actiepuntenlijst',
    meeting: true,
    prompt: NOTULEN_PROMPT,
  },
  {
    id: 'letterlijk',
    name: 'Letterlijk 1:1',
    description: 'Exacte woorden, zonder bewerking',
    meeting: false,
    prompt: null,
  },
  {
    id: 'opgeschoond',
    name: 'Opgeschoond letterlijk',
    description: 'Exacte betekenis, zonder stopwoorden en herhalingen',
    meeting: false,
    prompt: `Herschrijf het transcript hieronder als "opgeschoond letterlijk" transcript in de oorspronkelijke taal. Verwijder stopwoorden (eh, ehm, nou ja, zeg maar), herhalingen, valse starts en haperingen, maar behoud de exacte betekenis en de volgorde. Vat niets samen en laat niets inhoudelijks weg. Behoud sprekerlabels en tijdstempels in dezelfde vorm. Geef het resultaat in Markdown.`,
  },
  {
    id: 'interview',
    name: 'Interview V&A',
    description: 'Vraag- en antwoordparen per onderwerp',
    meeting: false,
    prompt: `Zet het transcript hieronder om naar een interview in vraag-en-antwoordvorm, in het Nederlands. Groepeer per onderwerp met een kop "## <onderwerp>". Schrijf elke vraag als "**V:** ..." en elk antwoord als "**A:** ...". Antwoorden mogen licht geredigeerd worden voor leesbaarheid, maar behoud de inhoud en verzin niets.`,
  },
  {
    id: 'samenvatting',
    name: 'Samenvatting + acties',
    description: 'Korte samenvatting met to-do\'s',
    meeting: false,
    prompt: `Maak in het Nederlands een beknopte samenvatting van het transcript hieronder. Structuur in Markdown:
## Samenvatting
(5–10 bullets met de kern)
## Actiepunten
| Actiepunt | Eigenaar | Deadline |
Gebruik "n.n.b." waar onbekend. Verzin niets.`,
  },
];
