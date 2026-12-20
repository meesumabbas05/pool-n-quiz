// Candidate identities for the k6 script. Plain ES module (also imported by a unit test).
const letters = (n) => {
  let s = ''
  let v = n
  do {
    s = String.fromCharCode(97 + (v % 26)) + s
    v = Math.floor(v / 26)
  } while (v > 0)
  return s
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * Unique per VU and per run. Phone: 03 + 3 digits of the run nonce + 6 digits of the VU id
 * (11 digits, a valid Pakistani mobile number), so up to 1,000,000 VUs of one run differ.
 * The name is built from the full VU id and the nonce. `dob` is a valid 'YYYY-MM-DD'.
 */
export function identity(vu, nonce) {
  const run = String(nonce % 1000).padStart(3, '0')
  const who = `${cap(letters(vu))}${cap(letters(nonce % 100000))}`
  return {
    language: 'en',
    name: `Load${who}`,
    fatherName: `Father${who}`,
    phone: `03${run}${String(vu % 1000000).padStart(6, '0')}`,
    // Always a real, past calendar date (day 1-28): the date of birth is required (Stage I).
    dob: `${2005 + (vu % 10)}-${String(1 + (vu % 12)).padStart(2, '0')}-${String(1 + (vu % 28)).padStart(2, '0')}`,
  }
}
