// Word lists used by the delivery metrics. Everything here is matched against
// normalised tokens (see normToken). Phrases are arrays of tokens.
// Covers Indian English, romanised Hinglish and common Devanagari forms.

export function normToken(raw: string): string {
  return raw
    .normalize("NFC")
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    // strip leading/trailing punctuation but keep inner apostrophes, %, digits, Devanagari
    .replace(/^[^\p{L}\p{N}₹%]+|[^\p{L}\p{N}%']+$/gu, "")
    .replace(/'+$/g, "");
}

/** Sounds that some STT providers drop unless asked to keep verbatim output. */
export const DISFLUENCY_SOUNDS = new Set([
  "um", "umm", "ummm", "uh", "uhh", "uhhh", "uhm", "er", "erm", "ah", "ahh", "hmm", "hmmm", "mm", "mmm",
  "उम", "उम्म", "अं", "आं",
]);

/** Single-token fillers (always counted). */
export const FILLER_WORDS = new Set([
  ...DISFLUENCY_SOUNDS,
  "basically",
  "actually",
  "matlab",
  "yaani",
  "yani",
  "मतलब",
  "यानी",
]);

/** Multi-token fillers. */
export const FILLER_PHRASES: string[][] = [
  ["you", "know"],
  ["i", "mean"],
];

/** "like" is a filler unless it follows one of these (comparison / verb uses). */
export const LIKE_NON_FILLER_PREV = new Set([
  "i", "we", "you", "they", "he", "she", "i'd", "we'd", "you'd", "they'd", "he'd", "she'd",
  "would", "wouldn't", "don't", "didn't", "doesn't", "do", "does", "did", "really", "also",
  "look", "looks", "looked", "looking", "feel", "feels", "felt", "seem", "seems", "seemed",
  "sound", "sounds", "sounded", "more", "much", "something", "anything", "nothing", "things",
  "stuff", "exactly", "people", "tools", "companies", "products", "would've", "i'll", "we'll",
]);

/** "you know" is not a filler after these (e.g. "do you know", "if you know"). */
export const YOU_KNOW_NON_FILLER_PREV = new Set(["do", "did", "don't", "if", "as", "would", "will", "can"]);

export const HEDGE_PHRASES: string[][] = [
  ["i'll", "try"],
  ["i", "will", "try"],
  ["i'd", "try"],
  ["i", "would", "try"],
  ["i", "can", "try"],
  ["sort", "of"],
  ["kind", "of"],
  ["kinda"],
  ["sorta"],
  ["i", "guess"],
  ["maybe"],
  ["probably"],
  ["i'm", "not", "sure"],
  ["i", "am", "not", "sure"],
  ["not", "sure"],
  ["hopefully"],
  ["i", "suppose"],
  ["more", "or", "less"],
  ["i", "hope"],
  ["somewhat"],
  ["shayad"],
  ["शायद"],
];

/** "kind of"/"sort of" are nouns, not hedges, after these. */
export const KIND_OF_NOUN_PREV = new Set([
  "what", "which", "this", "that", "these", "those", "the", "a", "any", "some", "every", "same",
  "different", "all", "one", "kind", "right", "other", "new", "particular", "that's", "what's",
]);

export const APOLOGY_PHRASES: string[][] = [
  ["sorry"],
  ["i", "apologize"],
  ["i", "apologise"],
  ["apologies"],
  ["my", "bad"],
  ["excuse", "me"],
  ["pardon"],
];

export const I_WORDS = new Set([
  "i", "i'm", "i've", "i'd", "i'll", "me", "my", "mine", "myself",
  "maine", "mera", "meri", "mere", "mujhe", "mujhko",
  "मैं", "मैंने", "मेरा", "मेरी", "मेरे", "मुझे",
]);

export const WE_WORDS = new Set([
  "we", "we're", "we've", "we'd", "we'll", "us", "our", "ours", "ourselves",
  "humne", "hamara", "hamari", "hamare", "humein", "hamne",
  "हम", "हमने", "हमारा", "हमारी", "हमारे", "हमें",
]);

export const MINIMISER_PHRASES: string[][] = [
  ["helped", "with"],
  ["helped", "out", "with"],
  ["assisted", "with"],
  ["assisted", "in"],
  ["was", "part", "of"],
  ["was", "involved", "in"],
  ["a", "small", "part"],
  ["a", "little", "bit"],
  ["nothing", "much"],
  ["not", "much"],
  ["just"],
  ["only"],
  ["merely"],
  ["simply"],
];
/** Minimisers that are strong on their own (one is enough to flag underselling). */
export const STRONG_MINIMISERS = new Set(["helped with", "helped out with", "assisted with", "assisted in", "was part of", "was involved in", "a small part"]);

export const NUMBER_WORDS = new Set([
  "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty",
  "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand",
  "lakh", "lakhs", "lac", "lacs", "crore", "crores", "million", "millions", "billion", "percent",
  "percentage", "double", "doubled", "twice", "triple", "tripled", "half", "halved", "dozen",
  "lpa", "hazaar", "hazar", "हज़ार", "लाख", "करोड़",
]);

export function isNumberToken(tok: string): boolean {
  if (!tok) return false;
  if (/\d/.test(tok)) return true;
  if (tok.includes("%") || tok.includes("₹")) return true;
  return NUMBER_WORDS.has(tok);
}
