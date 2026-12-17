import type { Lang } from '@quiz/shared'
import { en } from './en.js'
import { ro } from './ro.js'
import { ur } from './ur.js'

export type Dict = Record<keyof typeof en, string>
export type Key = keyof Dict

export const dictionaries: Record<Lang, Dict> = { ur, en, ro }

/** Each language's own name, shown in the language picker. */
export const LANGUAGE_NAMES: Record<Lang, string> = { ur: 'اردو', en: 'English', ro: 'Roman Urdu' }

export const dirOf = (lang: Lang): 'rtl' | 'ltr' => (lang === 'ur' ? 'rtl' : 'ltr')

/** Looks a label up; `{name}` placeholders are filled from `vars`. */
export function t(lang: Lang, key: Key, vars?: Record<string, string | number>): string {
  const text = dictionaries[lang][key]
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m))
}
