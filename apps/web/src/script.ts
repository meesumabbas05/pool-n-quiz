// Free text typed by an admin (quiz title, question text, options) can be in either script, whatever
// the language of the page around it. The first letter decides: Arabic script is rtl and set in
// Nastaliq (lang "ur"); anything else is ltr (lang "en", Poppins). Used with text-align: start, so a
// Latin title is always left-aligned and an Urdu title always right-aligned.
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/
const LETTER = /\p{L}/u

export type Script = 'arabic' | 'latin'

export function scriptOf(text: string): Script {
  for (const ch of text) {
    if (LETTER.test(ch)) return ARABIC.test(ch) ? 'arabic' : 'latin'
  }
  return 'latin'
}

/** The `dir` and `lang` attributes for a piece of free text. */
export function textAttrs(text: string): { dir: 'rtl' | 'ltr'; lang: 'ur' | 'en' } {
  return scriptOf(text) === 'arabic' ? { dir: 'rtl', lang: 'ur' } : { dir: 'ltr', lang: 'en' }
}
