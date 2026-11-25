// Default output templates. `prompt: null` means no LLM step (pure 1:1 transcript).
// Users can edit these and add their own in Instellingen → Sjablonen.

// Earlier built-in versions, so saved copies that were never edited can be upgraded.
const NOTULEN_PROMPT_V1 = "Je bent een ervaren, nauwkeurige notulist. Maak op basis van het transcript hieronder notulen in het Nederlands.\n\nGebruik exact deze structuur in Markdown:\n\n# Notulen — {{titel}}\n\n**Datum:** {{datum}}\n**Aanwezigen:** {{aanwezigen}}\n\n## Agenda en bespreking\n\nBehandel elk agendapunt dat in de vergadering is langsgekomen, in de volgorde waarin het besproken is. Gebruik per agendapunt een kop \"### <nummer>. <titel agendapunt>\" met daaronder puntsgewijs (bullets) wat er besproken is: standpunten, argumenten, toelichtingen en conclusies. Kort en zakelijk, maar volledig.\n\n## Besluitenlijst\n\nEen Markdown-tabel met de kolommen: | Nr. | Besluit | Agendapunt |\nNeem alleen besluiten op die daadwerkelijk genomen zijn. Zijn er geen besluiten, schrijf dan \"Geen besluiten genomen.\"\n\n## Actiepuntenlijst\n\nEen Markdown-tabel met de kolommen: | Nr. | Actiepunt | Eigenaar | Deadline | Agendapunt |\nGebruik \"n.n.b.\" als eigenaar of deadline niet genoemd zijn. Zijn er geen actiepunten, schrijf dan \"Geen actiepunten.\"\n\nRegels:\n- Verzin niets; gebruik alleen informatie uit het transcript.\n- Is er een agenda meegegeven, volg dan die indeling en nummering. Onderwerpen die niet op de agenda stonden komen onder een apart punt \"Rondvraag / overige onderwerpen\".\n- Is er geen agenda meegegeven, leid de agendapunten dan af uit het gesprek.\n- Gebruik sprekernamen als die bekend zijn; anders de sprekerlabels uit het transcript.";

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
- Aanwezigen: is er een lijst met aanwezigen opgegeven, gebruik dan precies die lijst. Is er geen lijst opgegeven, stel de lijst dan samen uit het transcript: neem iedereen op die aan het woord is, bij naam wordt aangesproken of zichzelf voorstelt. Neem geen personen op die alleen over worden gesproken maar niet deelnemen (bijv. "ik heb het met Peter besproken"). Zet achter een afgeleide lijst "(afgeleid uit het gesprek)". Zijn er helemaal geen namen te herleiden, schrijf dan "n.n.b.".
- Koppel sprekerlabels (zoals "Spreker 1") aan namen wanneer dat uit het gesprek duidelijk blijkt, en gebruik dan overal de naam. Is het niet duidelijk, gebruik dan het sprekerlabel.`;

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

/** Older default prompts per built-in template id (unchanged saved copies get upgraded). */
export const PREVIOUS_PROMPTS = { notulen: [NOTULEN_PROMPT_V1] };
