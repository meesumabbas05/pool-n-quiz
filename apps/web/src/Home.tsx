// The bare site address (/). Candidates arrive through /q/<slug> (QR code or link) and admins
// through /admin; anyone who types just the domain gets this short note. Inline styles and no
// web font keep it inside the entry chunk at almost no cost.
const page = {
  maxWidth: '32rem',
  margin: '0 auto',
  padding: '3rem 1.25rem',
  font: '16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  color: '#1b1f23',
  textAlign: 'center' as const,
}
const urdu = {
  marginTop: '1.5rem',
  fontFamily: '"Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", "Noto Naskh Arabic", serif',
  fontSize: '1.15em',
  lineHeight: 2.2,
}

export function Home() {
  return (
    <main style={page}>
      <h1 style={{ fontSize: '1.5rem', margin: '0 0 1rem' }}>Welcome to the quiz</h1>
      <p>Please scan the QR code or open the quiz link you were given.</p>
      <div lang="ur" dir="rtl" style={urdu}>
        <p style={{ fontWeight: 600, margin: 0 }}>کوئز میں خوش آمدید</p>
        <p style={{ margin: 0 }}>
          براہِ کرم آپ کو دیا گیا کیو آر کوڈ اسکین کریں یا کوئز کا لنک کھولیں۔
        </p>
      </div>
      <p style={{ marginTop: '3rem', fontSize: '0.875rem' }}>
        <a href="/admin" style={{ color: '#57606a' }}>
          Organisers: sign in
        </a>
      </p>
    </main>
  )
}
