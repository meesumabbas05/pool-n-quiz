import { textAttrs } from '../script.js'

/** Page name as the heading; the quiz title sits under it as a quieter subtitle (docs/ui-audit.md A4). */
export function PageHeading({ name, quizTitle }: { name: string; quizTitle: string }) {
  return (
    <>
      <h1>{name}</h1>
      <p class="subtitle clamp2" title={quizTitle} {...textAttrs(quizTitle)}>
        {quizTitle}
      </p>
    </>
  )
}
