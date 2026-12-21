// Seeds the local emulators (project demo-quiz, default ports) with extreme data for UI checks.
// Usage: node seed-long.mjs <outfile.json>
import { writeFileSync } from 'node:fs'

const AUTH = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'}/identitytoolkit.googleapis.com/v1`
const FN = `http://${process.env.FUNCTIONS_EMULATOR_HOST ?? '127.0.0.1:5001'}/demo-quiz/asia-south1`
const out = process.argv[2] ?? 'seed-long.json'

async function signUp(email) {
  const r = await fetch(`${AUTH}/accounts:signUp?key=fake`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'secret123', returnSecureToken: true }),
  })
  return r.json()
}
async function call(name, data, token) {
  const r = await fetch(`${FN}/${name}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ data }),
  })
  const j = await r.json()
  if (j.error) console.log('ERR', name, JSON.stringify(j.error).slice(0, 400))
  return j.result
}

const stamp = Date.now().toString(36)
const email = `averyveryverylongadministratoremailaddress.${stamp}@example-organisation-with-long-domain.com`
const owner = await signUp(email)
await call('ensureAdmin', { name: 'Owner' }, owner.idToken)
const T = owner.idToken

const LONG_EN_TITLE =
  'Bahar-e-Danish Season 4 National Qualifier Round for Schools, Colleges and Madaris across Karachi, Lahore and Islamabad (Morning Batch)'
const LONG_UR_TITLE =
  'بہارِ دانش سیزن چار، کراچی، لاہور اور اسلام آباد کے اسکولوں، کالجوں اور مدارس کے لیے قومی کوالیفائر راؤنڈ (صبح کا گروپ)'
const UNBROKEN = 'Supercalifragilisticexpialidocious-Pneumonoultramicroscopicsilicovolcanoconiosis'

const cats = [
  {
    id: 'gk',
    name: 'General knowledge about Pakistan, its history, geography and culture since 1947',
    count: 2,
  },
  { id: 'isl', name: 'اسلامیات: سیرتِ نبوی، قرآن، حدیث اور فقہ کے بنیادی سوالات', count: 2 },
  { id: 'unb', name: UNBROKEN.slice(0, 90), count: 1 },
  ...Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, name: `Category ${i + 1}`, count: 1 })),
]
const base = {
  durationSec: 3600,
  questionsPerAttempt: 10,
  categories: cats,
  languages: ['ur', 'en', 'ro'],
  marksPerQuestion: 1,
  negativeMarking: { enabled: true, penalty: 0.25 },
  rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
  display: { shuffleOptions: false, autoSubmitAfterSwitches: 0, tabWarningText: {} },
  ageLimit: { minAge: 10, maxAge: 18, asOf: '2027-01-01' },
}
const quizzes = {}
for (const [key, title] of [
  ['en', LONG_EN_TITLE],
  ['ur', LONG_UR_TITLE],
  ['unb', UNBROKEN + UNBROKEN],
]) {
  const slug = `long-${key}-${stamp}`
  const r = await call('createQuiz', { config: { ...base, title: title.slice(0, 200), slug } }, T)
  quizzes[key] = { slug, quizId: r?.quizId }
}
// a short, normal quiz too
const short = await call(
  'createQuiz',
  {
    config: {
      ...base,
      title: 'Quiz',
      slug: `short-${stamp}`,
      categories: [{ id: 'gk', name: 'GK', count: 1 }],
      questionsPerAttempt: 1,
      languages: ['en'],
    },
  },
  T,
)
quizzes.short = { slug: `short-${stamp}`, quizId: short?.quizId }

const longQ = {
  en: 'Which of the following statements best describes the reasons why the capital of Pakistan was moved from Karachi to Islamabad in the 1960s, considering security, climate, central location and the planned development of a new administrative city near Rawalpindi?',
  ur: 'مندرجہ ذیل میں سے کون سا بیان سب سے بہتر طور پر وضاحت کرتا ہے کہ ۱۹۶۰ کی دہائی میں پاکستان کا دارالحکومت کراچی سے اسلام آباد کیوں منتقل کیا گیا، سلامتی، آب و ہوا، مرکزی محل وقوع اور راولپنڈی کے قریب ایک نئے انتظامی شہر کی منصوبہ بندی کو مدِنظر رکھتے ہوئے؟',
  ro: 'Mundarja zail mein se kaun sa bayan sab se behtar tor par wazahat karta hai ke 1960 ki dahai mein Pakistan ka darul hukoomat Karachi se Islamabad kyun muntaqil kiya gaya?',
}
const longOpts = {
  en: [
    'Because Karachi was considered too exposed to the sea and too far from the northern regions where most of the army was based at the time',
    'Climate',
    UNBROKEN,
    'All of the above, together with several other administrative and economic considerations that were discussed in the cabinet',
    'None',
    'Option six with a medium length',
  ],
  ur: [
    'کیونکہ کراچی سمندر کے بہت قریب تھا اور شمالی علاقوں سے بہت دور تھا جہاں اس وقت فوج کا بڑا حصہ تعینات تھا',
    'آب و ہوا',
    'مرکزی محل وقوع',
    'مندرجہ بالا سب، اور کئی دوسری انتظامی اور معاشی وجوہات جن پر کابینہ میں بحث ہوئی',
    'کوئی نہیں',
    'چھٹا جواب',
  ],
  ro: [
    'Kyun ke Karachi samandar ke bohat qareeb tha aur shumali ilaqon se bohat door tha',
    'Aab o hawa',
    UNBROKEN,
    'Mundarja bala sab',
    'Koi nahi',
    'Chhata jawab',
  ],
}
for (const [key, q] of Object.entries(quizzes)) {
  if (!q.quizId) continue
  const langs = key === 'short' ? ['en'] : ['ur', 'en', 'ro']
  const catIds =
    key === 'short' ? ['gk'] : ['gk', 'gk', 'isl', 'isl', 'unb', 'c0', 'c1', 'c2', 'c3', 'c4']
  for (let i = 0; i < catIds.length; i++) {
    const text = {},
      options = {}
    for (const l of langs) {
      text[l] = i === 0 ? longQ[l] : i === 1 ? `${UNBROKEN} ${l}` : `Question ${i + 1} (${l}) short`
      options[l] = i === 0 ? longOpts[l] : ['Yes', 'No', 'Maybe', UNBROKEN.slice(0, 40)]
    }
    await call(
      'saveQuestion',
      {
        quizId: q.quizId,
        question: {
          externalId: `Q-${i}`,
          categoryId: catIds[i],
          text,
          options,
          correctIndex: 0,
          active: true,
        },
      },
      T,
    )
  }
  const now = Date.now()
  for (let w = 0; w < 6; w++) {
    await call(
      'saveWindow',
      {
        quizId: q.quizId,
        window: {
          label:
            w === 0
              ? 'Morning batch for schools in Karachi Lahore Islamabad and Peshawar region'
              : `Batch ${w}`,
          startAt: now - 3600_000 + w * 86400_000,
          endAt: now + 7200_000 + w * 86400_000,
        },
      },
      T,
    )
  }
}

// candidates: start + submit for the long-English quiz
const names = [
  [
    'Muhammad Abdul Rahman Al Hashimi Al Qurayshi Yousufzai Khan Durrani Niazi Baloch Rajput',
    'Ghulam Muhammad Abdul Qadir Jilani Siddiqui Farooqi Usmani Hashmi Qureshi Ansari',
  ],
  [
    'Muhammadabdulrahmanalhashimialqurayshiyousufzaikhandurraniniazi',
    'Abdulqadirjilanisiddiquifarooqiusmanihashmiqureshiansariwala',
  ],
  ['Ali', 'Raza'],
]
let n = 0
for (const key of ['en', 'ur']) {
  const slug = quizzes[key].slug
  for (let i = 0; i < 24; i++) {
    const [name, fatherName] = names[i % 3]
    const phone = `0300${String(1000000 + n++).padStart(7, '0')}`
    const s = await call('startAttempt', {
      slug,
      language: i % 2 ? 'ur' : 'en',
      name:
        i < 3
          ? name
          : `${name.split(' ')[0]} ${String.fromCharCode(65 + (i % 26))}${'abcdefgh'[i % 8]}`,
      fatherName,
      phone,
      backupPhone: i === 0 ? '+92 300 1234567' : undefined,
      email:
        i === 0
          ? 'a.very.long.candidate.email.address.for.testing@some-school-domain-example.edu.pk'
          : undefined,
      dob: i % 5 === 0 ? '2005-02-28' : '2012-06-15',
      deviceId: `dev-${stamp}-${n}`,
    })
    if (s?.attemptId && i % 4 !== 3)
      await call('submitAttempt', { attemptId: s.attemptId, attemptToken: s.attemptToken })
  }
}
await call('gradeQuiz', { quizId: quizzes.en.quizId }, T)
writeFileSync(out, JSON.stringify({ email, password: 'secret123', quizzes }, null, 1))
console.log(JSON.stringify(quizzes))
