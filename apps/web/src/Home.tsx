// The bare site address (/). Candidates arrive through /q/<slug> (QR code or link) and admins
// through /admin; anyone who types just the domain gets this short note. The styles are a small
// sheet that ships with the entry chunk.
import { useEffect } from 'preact/hooks'
import { ensureUrduFont } from './candidate/font.js'
import './Home.css'

export function Home() {
  useEffect(() => ensureUrduFont(), [])
  return (
    <main class="home">
      <header class="home-hero">
        <img src="/brand/logo-512.webp" width={150} height={150} alt="Bahar-e-Danish" />
        <h1>Welcome to the quiz</h1>
        <p>Bahar-e-Danish Qualifier</p>
      </header>
      <div class="home-card">
        <p>Please scan the QR code or open the quiz link you were given.</p>
        <div class="divider" aria-hidden="true">
          ✦
        </div>
        <div lang="ur" dir="rtl" class="ur">
          <p>کوئز میں خوش آمدید</p>
          <p>براہِ کرم آپ کو دیا گیا کیو آر کوڈ اسکین کریں یا کوئز کا لنک کھولیں۔</p>
        </div>
      </div>
      <p class="home-link">
        <a href="/admin">Organisers: sign in</a>
      </p>
    </main>
  )
}
