// Languages used for per-language entity text (#265, #293). A language is a free ISO 639-1 code
// stored on `Platform.titleLanguage`; the list below only drives the picker, so a code outside it
// still renders (shown as the bare code). Pure — no Prisma, no React.

/** ISO 639-1 codes offered in the platform language picker, with English display names. */
export const COMMON_LANGUAGES: { code: string; label: string }[] = [
  { code: "cs", label: "Czech" },
  { code: "da", label: "Danish" },
  { code: "de", label: "German" },
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fi", label: "Finnish" },
  { code: "fr", label: "French" },
  { code: "hu", label: "Hungarian" },
  { code: "it", label: "Italian" },
  { code: "nl", label: "Dutch" },
  { code: "no", label: "Norwegian" },
  { code: "pl", label: "Polish" },
  { code: "pt", label: "Portuguese" },
  { code: "ro", label: "Romanian" },
  { code: "ru", label: "Russian" },
  { code: "sk", label: "Slovak" },
  { code: "sv", label: "Swedish" },
  { code: "uk", label: "Ukrainian" },
];

/**
 * Every ISO 639-1 language, with English display names (#2755). A contact's language may be any of
 * them — a buyer reads what they read, whatever the collection lists in — and {@link languageLabel}
 * names each. Sorted by code.
 */
export const ISO_639_1_LANGUAGES: { code: string; label: string }[] = [
  { code: "aa", label: "Afar" },
  { code: "ab", label: "Abkhazian" },
  { code: "ae", label: "Avestan" },
  { code: "af", label: "Afrikaans" },
  { code: "ak", label: "Akan" },
  { code: "am", label: "Amharic" },
  { code: "an", label: "Aragonese" },
  { code: "ar", label: "Arabic" },
  { code: "as", label: "Assamese" },
  { code: "av", label: "Avaric" },
  { code: "ay", label: "Aymara" },
  { code: "az", label: "Azerbaijani" },
  { code: "ba", label: "Bashkir" },
  { code: "be", label: "Belarusian" },
  { code: "bg", label: "Bulgarian" },
  { code: "bi", label: "Bislama" },
  { code: "bm", label: "Bambara" },
  { code: "bn", label: "Bengali" },
  { code: "bo", label: "Tibetan" },
  { code: "br", label: "Breton" },
  { code: "bs", label: "Bosnian" },
  { code: "ca", label: "Catalan" },
  { code: "ce", label: "Chechen" },
  { code: "ch", label: "Chamorro" },
  { code: "co", label: "Corsican" },
  { code: "cr", label: "Cree" },
  { code: "cs", label: "Czech" },
  { code: "cu", label: "Church Slavic" },
  { code: "cv", label: "Chuvash" },
  { code: "cy", label: "Welsh" },
  { code: "da", label: "Danish" },
  { code: "de", label: "German" },
  { code: "dv", label: "Divehi" },
  { code: "dz", label: "Dzongkha" },
  { code: "ee", label: "Ewe" },
  { code: "el", label: "Greek" },
  { code: "en", label: "English" },
  { code: "eo", label: "Esperanto" },
  { code: "es", label: "Spanish" },
  { code: "et", label: "Estonian" },
  { code: "eu", label: "Basque" },
  { code: "fa", label: "Persian" },
  { code: "ff", label: "Fula" },
  { code: "fi", label: "Finnish" },
  { code: "fj", label: "Fijian" },
  { code: "fo", label: "Faroese" },
  { code: "fr", label: "French" },
  { code: "fy", label: "Western Frisian" },
  { code: "ga", label: "Irish" },
  { code: "gd", label: "Scottish Gaelic" },
  { code: "gl", label: "Galician" },
  { code: "gn", label: "Guarani" },
  { code: "gu", label: "Gujarati" },
  { code: "gv", label: "Manx" },
  { code: "ha", label: "Hausa" },
  { code: "he", label: "Hebrew" },
  { code: "hi", label: "Hindi" },
  { code: "ho", label: "Hiri Motu" },
  { code: "hr", label: "Croatian" },
  { code: "ht", label: "Haitian Creole" },
  { code: "hu", label: "Hungarian" },
  { code: "hy", label: "Armenian" },
  { code: "hz", label: "Herero" },
  { code: "ia", label: "Interlingua" },
  { code: "id", label: "Indonesian" },
  { code: "ie", label: "Interlingue" },
  { code: "ig", label: "Igbo" },
  { code: "ii", label: "Sichuan Yi" },
  { code: "ik", label: "Inupiaq" },
  { code: "io", label: "Ido" },
  { code: "is", label: "Icelandic" },
  { code: "it", label: "Italian" },
  { code: "iu", label: "Inuktitut" },
  { code: "ja", label: "Japanese" },
  { code: "jv", label: "Javanese" },
  { code: "ka", label: "Georgian" },
  { code: "kg", label: "Kongo" },
  { code: "ki", label: "Kikuyu" },
  { code: "kj", label: "Kuanyama" },
  { code: "kk", label: "Kazakh" },
  { code: "kl", label: "Kalaallisut" },
  { code: "km", label: "Khmer" },
  { code: "kn", label: "Kannada" },
  { code: "ko", label: "Korean" },
  { code: "kr", label: "Kanuri" },
  { code: "ks", label: "Kashmiri" },
  { code: "ku", label: "Kurdish" },
  { code: "kv", label: "Komi" },
  { code: "kw", label: "Cornish" },
  { code: "ky", label: "Kyrgyz" },
  { code: "la", label: "Latin" },
  { code: "lb", label: "Luxembourgish" },
  { code: "lg", label: "Ganda" },
  { code: "li", label: "Limburgish" },
  { code: "ln", label: "Lingala" },
  { code: "lo", label: "Lao" },
  { code: "lt", label: "Lithuanian" },
  { code: "lu", label: "Luba-Katanga" },
  { code: "lv", label: "Latvian" },
  { code: "mg", label: "Malagasy" },
  { code: "mh", label: "Marshallese" },
  { code: "mi", label: "Maori" },
  { code: "mk", label: "Macedonian" },
  { code: "ml", label: "Malayalam" },
  { code: "mn", label: "Mongolian" },
  { code: "mr", label: "Marathi" },
  { code: "ms", label: "Malay" },
  { code: "mt", label: "Maltese" },
  { code: "my", label: "Burmese" },
  { code: "na", label: "Nauru" },
  { code: "nb", label: "Norwegian Bokmål" },
  { code: "nd", label: "North Ndebele" },
  { code: "ne", label: "Nepali" },
  { code: "ng", label: "Ndonga" },
  { code: "nl", label: "Dutch" },
  { code: "nn", label: "Norwegian Nynorsk" },
  { code: "no", label: "Norwegian" },
  { code: "nr", label: "South Ndebele" },
  { code: "nv", label: "Navajo" },
  { code: "ny", label: "Chichewa" },
  { code: "oc", label: "Occitan" },
  { code: "oj", label: "Ojibwe" },
  { code: "om", label: "Oromo" },
  { code: "or", label: "Odia" },
  { code: "os", label: "Ossetian" },
  { code: "pa", label: "Punjabi" },
  { code: "pi", label: "Pali" },
  { code: "pl", label: "Polish" },
  { code: "ps", label: "Pashto" },
  { code: "pt", label: "Portuguese" },
  { code: "qu", label: "Quechua" },
  { code: "rm", label: "Romansh" },
  { code: "rn", label: "Kirundi" },
  { code: "ro", label: "Romanian" },
  { code: "ru", label: "Russian" },
  { code: "rw", label: "Kinyarwanda" },
  { code: "sa", label: "Sanskrit" },
  { code: "sc", label: "Sardinian" },
  { code: "sd", label: "Sindhi" },
  { code: "se", label: "Northern Sami" },
  { code: "sg", label: "Sango" },
  { code: "si", label: "Sinhala" },
  { code: "sk", label: "Slovak" },
  { code: "sl", label: "Slovenian" },
  { code: "sm", label: "Samoan" },
  { code: "sn", label: "Shona" },
  { code: "so", label: "Somali" },
  { code: "sq", label: "Albanian" },
  { code: "sr", label: "Serbian" },
  { code: "ss", label: "Swati" },
  { code: "st", label: "Southern Sotho" },
  { code: "su", label: "Sundanese" },
  { code: "sv", label: "Swedish" },
  { code: "sw", label: "Swahili" },
  { code: "ta", label: "Tamil" },
  { code: "te", label: "Telugu" },
  { code: "tg", label: "Tajik" },
  { code: "th", label: "Thai" },
  { code: "ti", label: "Tigrinya" },
  { code: "tk", label: "Turkmen" },
  { code: "tl", label: "Tagalog" },
  { code: "tn", label: "Tswana" },
  { code: "to", label: "Tongan" },
  { code: "tr", label: "Turkish" },
  { code: "ts", label: "Tsonga" },
  { code: "tt", label: "Tatar" },
  { code: "tw", label: "Twi" },
  { code: "ty", label: "Tahitian" },
  { code: "ug", label: "Uyghur" },
  { code: "uk", label: "Ukrainian" },
  { code: "ur", label: "Urdu" },
  { code: "uz", label: "Uzbek" },
  { code: "ve", label: "Venda" },
  { code: "vi", label: "Vietnamese" },
  { code: "vo", label: "Volapük" },
  { code: "wa", label: "Walloon" },
  { code: "wo", label: "Wolof" },
  { code: "xh", label: "Xhosa" },
  { code: "yi", label: "Yiddish" },
  { code: "yo", label: "Yoruba" },
  { code: "za", label: "Zhuang" },
  { code: "zh", label: "Chinese" },
  { code: "zu", label: "Zulu" },
];

const LABEL_BY_CODE = new Map(ISO_639_1_LANGUAGES.map((l) => [l.code, l.label]));

/**
 * Normalise a stored / submitted language code: trimmed, lower-cased, region suffix dropped
 * (`pl-PL` → `pl`). Returns null for blanks so "not set" stays a single representation.
 */
export function normalizeLanguage(value: string | null | undefined): string | null {
  const code = (value ?? "").trim().toLowerCase().split(/[-_]/)[0];
  return code || null;
}

/** Human label for a language code, e.g. `Polish (pl)`. Unknown codes render as the bare code. */
export function languageLabel(code: string): string {
  const label = LABEL_BY_CODE.get(code);
  return label ? `${label} (${code})` : code;
}

/** Whether a normalised code reads as an ISO 639 code — two or three letters. */
export function isLanguageCode(code: string | null | undefined): code is string {
  return !!code && /^[a-z]{2,3}$/.test(code);
}

/**
 * The languages a material for a buyer can be put into (#2603): the ones the collection already uses —
 * its own default language first, then its platforms' listing languages and its albums' languages,
 * by name — plus any of `keep` (the language a contact already has, say) outside them, so a choice
 * made before is never dropped from its own selector. Normalised and each once. Using a language
 * nothing uses yet means adding it there first.
 */
export function languageChoices(
  defaultLanguage: string | null | undefined,
  usedLanguages: readonly (string | null | undefined)[],
  keep: readonly (string | null | undefined)[] = []
): string[] {
  const first = normalizeLanguage(defaultLanguage);
  const rest = new Set<string>();
  for (const value of [...usedLanguages, ...keep]) {
    const code = normalizeLanguage(value);
    if (code && code !== first) rest.add(code);
  }
  const byName = [...rest].sort((a, b) => languageLabel(a).localeCompare(languageLabel(b)));
  return first ? [first, ...byName] : byName;
}

/**
 * What a contact's **Language** field offers (#2755, the owner 2026-12-03): every ISO 639-1 language,
 * in two groups — `used`, the collection's own as {@link languageChoices} orders them, then `others`,
 * the rest by name. `keep` (the contact's saved code) lands among `others` when nothing uses it, so a
 * code outside the ISO list — one written through the API, say — still stays on its own field.
 */
export function contactLanguageChoices(
  defaultLanguage: string | null | undefined,
  usedLanguages: readonly (string | null | undefined)[],
  keep: readonly (string | null | undefined)[] = []
): { used: string[]; others: string[] } {
  const used = languageChoices(defaultLanguage, usedLanguages);
  const taken = new Set(used);
  const rest = new Set<string>();
  for (const value of [...ISO_639_1_LANGUAGES.map((l) => l.code), ...keep]) {
    const code = normalizeLanguage(value);
    if (code && !taken.has(code)) rest.add(code);
  }
  const others = [...rest].sort((a, b) => languageLabel(a).localeCompare(languageLabel(b)));
  return { used, others };
}

/** Whether `code` answers a typed search (#2755): its English name or its code contains the query,
 *  ignoring case and accents. A blank query matches every language. */
export function languageMatches(code: string, query: string): boolean {
  const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const q = fold(query.trim());
  return !q || fold(languageLabel(code)).includes(q);
}

/** The language a material for a buyer opens in (#2603): the contact's, else the one the material
 *  used before the contact had any — for a proposal the Direct platform's listing language, else the
 *  collection's. */
export function buyerMaterialLanguage(
  contactLanguage: string | null | undefined,
  ...fallbacks: (string | null | undefined)[]
): string | null {
  for (const value of [contactLanguage, ...fallbacks]) {
    const code = normalizeLanguage(value);
    if (code) return code;
  }
  return null;
}
