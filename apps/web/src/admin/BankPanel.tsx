import { bankPanel, type QuestionRow } from './question-doc.js'
import type { QuizConfig } from '@quiz/shared'

/** FR-3: bank size per category against count x names-per-phone, with a warning badge. */
export function BankPanel({
  config,
  questions,
}: {
  config: Pick<QuizConfig, 'categories' | 'rules'>
  questions: Pick<QuestionRow, 'categoryId' | 'active'>[]
}) {
  const rows = bankPanel(config, questions)
  return (
    <section aria-label="Bank size">
      <h2>Bank size</h2>
      <p class="note">
        Each category should hold at least its count x {config.rules.autoNamesPerPhone} (names per
        phone) active questions, so one phone never sees a repeat.
      </p>
      <table>
        <thead>
          <tr>
            <th>Category</th>
            <th>Active</th>
            <th>Needed</th>
            <th>Inactive</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.category.id} data-category={r.category.id}>
              <td>{r.category.name}</td>
              <td>{r.active}</td>
              <td>{r.needed}</td>
              <td>{r.inactive}</td>
              <td>
                {r.warning && (
                  <span class="badge warn" role="status">
                    Bank too small
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
