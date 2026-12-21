# UI audit and direction (UI/UX polish, long-data edge cases)

Made on 2026-12-21 from screenshots of every screen against local emulators,
seeded with extreme data: 130 to 200 character titles in English and Urdu, an
80-letter unbroken word, 90-character names, a 90-character email, long
questions with six options, 8 categories, 6 windows and 48 results rows.
Widths checked: 360 and 1280 for candidates, 390 and 1280 for admin.

Method: the unslop, frontend-design and ui-ux-pro-max skills, in polish mode.
The app already has a deliberate brand (Bahar-e-Danish teal and gold, cream
paper, Poppins, Urdu nastaliq). The brand palette, type, layout, features and
all candidate wording stay as they are. Only what the audit lists below changes.

## Direction

- **Product.** A qualifier quiz for Bahar-e-Danish. Candidates take it on
  their phones in Urdu, English or Roman Urdu; organisers run it from a laptop.
- **Character.** Calm, exact, a little ceremonial.
- **World.** A school exam hall and an illuminated manuscript: deep teal ink,
  gold leaf, cream paper.
- **Moments.**
  - Candidate pages: the hero with the logo.
  - Finish page: the submission-ID slip.
  - Admin pages stay quiet; their one moment is the ranked results table.
- **Signature.** The thin gold rule under cards and bars, which already
  exists. Keep it, and add no new decoration.

## Findings, candidate (phone first)

C1. **The long quiz title takes over the hero.**
- Language and details screens, 360 px: a 130-character title runs to six
  lines at about 26 px bold, pushing the form below the fold.
- Fix: a smaller, lighter hero title (about 20 to 22 px, weight 600) and a
  shorter hero, so the first field is visible on a 360×640 screen.
- Keep the full title visible here.

C2. **The quiz bar on the question, submit and finish screens grows with the title.**
- A long title makes the bar about 190 px tall at 360 px, a third of the
  screen, on every question.
- Fix: clamp the bar title to 2 lines with an ellipsis, and keep the full
  title available (title attribute or accessible name).
- The bar's height must not depend on the title beyond those 2 lines.
- The timer pill keeps its size and never wraps.

C3. **Headings use weight 700.**
- Bring them to 600 at most, with hierarchy from size and colour (unslop type
  pass).
- Urdu keeps its own face and line height; there is no tracking on Urdu.

C4. **Long unbroken words wrap mid-word** in questions, options and titles.
- This is correct (nothing overflows), so keep `overflow-wrap: anywhere`.
- Make sure every text container has it, including headings, option labels,
  the submission-ID card, error messages and select options.

C5. **Finish page.**
- The card sits at the top with an empty lower half on tall phones and on
  desktop. Balance it, e.g. centre the card vertically in the space below the bar.
- The submission ID must never wrap or overflow at 320 px.

C6. **Alignment rule** (owner rule, re-check after changes):
- an English title is always left-aligned, an Urdu one always right-aligned,
  whatever the page language;
- inputs holding a name, phone or email stay LTR.

C7. **The 320 px width and 200 % text zoom are untested.**
- At 320 px the date-of-birth row (day, month, year) and the timer next to a
  long title must still fit without horizontal scrolling.

## Findings, admin

A1. **Results table: columns are crushed at 1280 px.** This is the worst issue.
- The Window column breaks a label letter by letter ("Mornin / g / batch").
- Names wrap to 8 lines, and the father's name repeats underneath.
- Fix:
  - put the table in its own horizontally scrolling container with a sensible
    minimum width;
  - keep short columns on one line (rank, phone, submission ID, DoB, age,
    language, score, C/W/U, time, tab switches);
  - give the window label a max width with an ellipsis and the full label on
    hover or title;
  - clamp the name and father's name to 2 lines each;
  - keep the row actions (Details, More) on one line.

A2. **Results at 390 px: the page scrolls sideways (676 px wide).**
- The filter selects are about 620 px wide, and the table spills out of the page.
- Filters should wrap or stack in a grid with labels above the fields.
- Only the table container may scroll sideways, never the page.

A3. **Question bank at 390 px: the bank-size table overflows** (411 px wide).
- The status pill "Bank too small" wraps to two lines at every width; keep it
  on one line.

A4. **Page headings like "Results: <title>" run to 3 lines at large bold size.**
- Make the page name the heading, with the quiz title beneath it as a quieter
  subtitle clamped to 2 lines (full title on hover).
- An Urdu quiz title follows the alignment rule.

A5. **A long admin email in the top bar pushes against Sign out.**
- Truncate it with an ellipsis; the full address goes in the title.
- On a phone, hide it or move it under the bar.

A6. **Question list rows.**
- The Edit and Deactivate buttons follow the question text inline, so they
  wrap under it at random positions.
- Fix: put the text on the left, clamped to 2 lines, with the question ID
  before it and the actions in a right-hand column that never wraps.

A7. **Opening windows list.**
- Same problem as A6: put the label and times on the left and the actions on
  the right.
- Clamp a long label to 1 to 2 lines.

A8. **Urdu text alignment in admin.**
- An Urdu quiz title on the quiz list, an Urdu category name in the question
  bank headings and the Edit-quiz category inputs are left-aligned.
- They should be right-aligned and RTL, e.g. `dir="auto"` on user-content
  elements, using the same rule as the candidate pages.

A9. **Edit quiz form.**
- The "Age measured on" date input is small and unstyled; make it match the
  other inputs.
- Locked fields are only tinted. Add a small lock note or icon next to each
  locked label so it is clear why they can't be edited.

A10. **Buttons and actions.**
- Several groups mix filled gold, outline and disabled buttons with uneven
  gaps (Results: Re-grade, Export row; Link page: Open / Close / Clear).
- Use one primary action per group, consistent gaps on the 4 px scale and the
  same control height.

A11. **Empty states and loading.**
- Check that each list (quizzes, questions, windows, results, pending names,
  imports, admins) has a plain empty message and a loading state that doesn't
  jump.

## Not changing

- **Text:** candidate wording, which the owner just set (the sheet in
  docs/ui-text/).
- **Brand:** the colours, the logo and the fonts.
- **Structure:** the features, the order of sections and the routes.
- **Bundle:** the candidate page must stay under 120 KB gzip on first load,
  and admin code must never load on the candidate page.
