// Screenshots every candidate and admin screen against the LOCAL emulators + vite (port 5173) only.
// Usage: node shots.mjs <seed.json> <outdir> [baseUrl] [cand|admin]
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const seed = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const OUT = process.argv[3]
const BASE = process.argv[4] ?? 'http://localhost:5173'
mkdirSync(OUT, { recursive: true })
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let port = 9400

async function session(width, fn, { height = 900, mobile = width < 768 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'chr-'))
  const p = port++
  const proc = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${p}`,
      `--user-data-dir=${dir}`,
      '--no-first-run',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  let targets
  for (let i = 0; i < 60; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${p}/json`)).json()
      if (targets.length) break
    } catch {
      // Chrome is not listening yet; retry
    }
    await sleep(200)
  }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0
  const pending = new Map()
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && pending.has(d.id)) {
      pending.get(d.id)(d)
      pending.delete(d.id)
    }
  }
  const send = (method, params = {}) =>
    new Promise((res) => {
      const i = ++id
      pending.set(i, res)
      ws.send(JSON.stringify({ id: i, method, params }))
    })
  const ev = async (expr) =>
    (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }))
      .result?.result?.value
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile })
  const b = {
    ev,
    async go(url, wait = 2200) {
      await send('Page.navigate', { url: BASE + url })
      await sleep(wait)
      // ZOOM=2 doubles the root font size (like 200 % text zoom) after every page load
      if (process.env.ZOOM)
        await ev(`document.documentElement.style.fontSize='${Number(process.env.ZOOM) * 100}%'`)
    },
    async shot(name) {
      const h = await ev(
        'Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)',
      )
      const r = await send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height: Math.min(h, 6000), scale: 1 },
      })
      writeFileSync(join(OUT, `${name}-${width}.png`), Buffer.from(r.result.data, 'base64'))
      const over = await ev(
        `(()=>{const W=document.documentElement.clientWidth;const bad=[];for(const e of document.querySelectorAll('body *')){const r=e.getBoundingClientRect();if(r.width>0&&(r.right>W+1||r.left<-1)&&getComputedStyle(e).position!=='fixed')bad.push((e.className||e.tagName)+':'+Math.round(r.left)+'-'+Math.round(r.right))}return {W,scrollW:document.documentElement.scrollWidth,bad:bad.slice(0,6)}})()`,
      )
      // Clipped = text wider/taller than its box with no ellipsis/clamp AND no title attribute with the full text.
      // Ellipsised or line-clamped text is fine when its element (or an ancestor) carries a title.
      const clipped = await ev(
        `(()=>{const out=[];for(const e of document.querySelectorAll('body *')){if(!e.textContent.trim())continue;const s=getComputedStyle(e);if(s.position==='absolute'&&e.clientWidth<=1)continue;const ell=s.textOverflow==='ellipsis'||s.webkitLineClamp!=='none'&&s.webkitLineClamp!=='';const titled=!!e.closest('[title]');const wide=e.scrollWidth>e.clientWidth+1&&!['visible','auto','scroll'].includes(s.overflowX);const tall=e.scrollHeight>e.clientHeight+1&&s.overflowY==='hidden';if((wide||tall)&&e.children.length===0&&!(ell&&titled))out.push((e.className||e.tagName)+':'+e.textContent.trim().slice(0,30));else if(tall&&ell&&!titled)out.push('NOTITLE '+(e.className||e.tagName)+':'+e.textContent.trim().slice(0,30))}return out.slice(0,6)})()`,
      )
      console.log(
        `${name}-${width}`,
        over?.scrollW > over?.W
          ? `HORIZONTAL OVERFLOW ${over.scrollW}>${over.W} ${over.bad.join(' | ')}`
          : 'ok',
        clipped?.length ? `CLIPPED ${clipped.join(' | ')}` : '',
      )
    },
    async click(sel, text) {
      return ev(
        `(()=>{const els=[...document.querySelectorAll(${JSON.stringify(sel)})];const e=${text ? `els.find(x=>x.textContent.trim().includes(${JSON.stringify(text)}))` : 'els[0]'};if(!e)return false;e.click();return true})()`,
      )
    },
    async input(sel, val) {
      await ev(
        `(()=>{const e=document.querySelector(${JSON.stringify(sel)});const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(e,${JSON.stringify(val)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`,
      )
    },
    async select(sel, val) {
      await ev(
        `(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.value=${JSON.stringify(val)};e.dispatchEvent(new Event('change',{bubbles:true}));e.dispatchEvent(new Event('input',{bubbles:true}))})()`,
      )
    },
  }
  try {
    await fn(b)
  } finally {
    ws.close()
    proc.kill()
    // each run uses a throwaway Chrome profile (~50 MB); remove it once Chrome has exited
    await new Promise((r) => (proc.exitCode !== null ? r() : proc.once('exit', r)))
    rmSync(dir, { recursive: true, force: true })
  }
}

const LONG_NAME = 'Muhammad Abdul Rahman Al Hashimi Al Qurayshi Yousufzai Khan Durrani Niazi Baloch'
let phoneSeq = Number(String(Date.now()).slice(-6))

async function candidate(width, key, lang) {
  const { slug } = seed.quizzes[key]
  await session(width, async (b) => {
    await b.go(`/q/${slug}`)
    if (lang === 'en' && key === 'en') await b.shot(`c-${key}-language`)
    await b.click('.cq-lang button', { ur: 'اردو', en: 'English', ro: 'Roman Urdu' }[lang])
    await sleep(600)
    await b.click('form.cq-card button[type=submit]')
    await sleep(500)
    await b.shot(`c-${key}-${lang}-identity-errors`)
    await b.input('input[name=name]', LONG_NAME)
    await b.input('input[name=fatherName]', LONG_NAME)
    await b.input('input[name=phone]', `0301${String(phoneSeq++).padStart(7, '0')}`)
    await b.input(
      'input[name=email]',
      'a.very.long.candidate.email.address.for.testing@some-school-domain-example.edu.pk',
    )
    await b.select('select[name=dobDay]', '15')
    await b.select('select[name=dobMonth]', '6')
    await b.select('select[name=dobYear]', '2012')
    await b.shot(`c-${key}-${lang}-identity-filled`)
    await b.click('form.cq-card button[type=submit]')
    await sleep(3000)
    await b.shot(`c-${key}-${lang}-question1`)
    await b.click('.cq-opt')
    await sleep(300)
    for (let i = 0; i < 12; i++) {
      if (!(await b.ev(`!!document.querySelector('.cq-opts')`))) break
      if (i === 1) await b.shot(`c-${key}-${lang}-question2`)
      await b.click('button.cq-btn')
      await sleep(1500)
    }
    await b.shot(`c-${key}-${lang}-submit`)
    await b.click('button.cq-btn')
    await sleep(2500)
    await b.shot(`c-${key}-${lang}-done`)
  })
}

async function admin(width) {
  const { en } = seed.quizzes
  await session(width, async (b) => {
    await b.go('/admin/signin')
    await b.shot('a-signin')
    await b.go('/admin/signup')
    await b.shot('a-signup')
    await b.go('/admin/signin')
    await b.input('input[type=email]', seed.email)
    await b.input('input[type=password]', seed.password)
    await b.click('button[type=submit]')
    await sleep(3000)
    await b.shot('a-list')
    await b.go('/admin/quizzes/new')
    await b.shot('a-new')
    for (const k of ['en', 'ur', 'unb']) {
      const q = seed.quizzes[k].quizId
      await b.go(`/admin/quizzes/${q}/edit`, 3000)
      await b.shot(`a-${k}-edit`)
      await b.go(`/admin/quizzes/${q}/questions`, 3000)
      await b.shot(`a-${k}-questions`)
      await b.go(`/admin/quizzes/${q}/link`, 3000)
      await b.shot(`a-${k}-link`)
      await b.go(`/admin/quizzes/${q}/results`, 4000)
      await b.shot(`a-${k}-results`)
    }
    await b.go(`/admin/quizzes/${en.quizId}/import`, 3000)
    await b.shot('a-import')
    await b.go(`/admin/quizzes/${en.quizId}/questions`, 3000)
    if (await b.click('button', 'Edit')) {
      await sleep(1200)
      await b.shot('a-question-editor')
    }
    await b.go(`/admin/quizzes/${en.quizId}/results`, 4000)
    if (await b.click('button', 'Details')) {
      await sleep(2000)
      await b.shot('a-results-drawer')
    }
  })
}

const only = process.argv[5]
const widths = { cand: [320, 360, 768, 1280], admin: [1280, 768, 390, 320] }
if (process.env.WIDTHS) {
  const w = process.env.WIDTHS.split(',').map(Number) // e.g. WIDTHS=320,360
  widths.cand = w
  widths.admin = w
}
if (!only || only === 'cand') {
  for (const w of widths.cand) {
    await session(w, async (b) => {
      await b.go('/q/no-such-quiz-xyz')
      await b.shot('c-notfound')
    })
    await candidate(w, 'en', 'en')
    await candidate(w, 'ur', 'ur')
    await candidate(w, 'unb', 'ro')
  }
}
if (!only || only === 'admin') for (const w of widths.admin) await admin(w)
