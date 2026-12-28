// Fails if any file git would commit looks like it holds a key.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const PATTERNS = {
  'private key': /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z ]*-----/,
  'GitHub token': /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/,
  'secret key (sk-)': /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}/,
  'AWS key id': /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}/,
  'Google API key': /AIza[0-9A-Za-z_-]{30,}/,
  'Supabase secret key': /sb_secret_[A-Za-z0-9_-]{8,}/,
  'Slack token': /xox[abeoprs]-[A-Za-z0-9-]{10,}/,
  JWT: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
}

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\0')
  .filter((file) => file && existsSync(file)) // skips files deleted but not yet committed

if (files.length === 0) throw new Error('no files to scan')

let found = 0
function scan(raw, where) {
  // Dropping NUL bytes keeps UTF-16 text readable.
  const text = raw.replaceAll('\0', '')
  for (const [name, pattern] of Object.entries(PATTERNS)) {
    if (pattern.test(text)) {
      console.error(`possible ${name} in ${where}`)
      found++
    }
  }
}

for (const file of files) scan(readFileSync(file, 'latin1'), file)

// A key that was committed and later deleted is still public, so read the history too.
const git = (...args) => execFileSync('git', args, { encoding: 'latin1', maxBuffer: 2 ** 29 })
if (git('rev-parse', '--is-shallow-repository').trim() !== 'false') {
  throw new Error('shallow clone: the history cannot be scanned')
}
scan(
  git('log', '-p', '-m', '--text', '--no-textconv', '--no-ext-diff', '--format=%B', 'HEAD'),
  'commit history',
)

if (found) process.exit(1)
console.log(`key scan: ${files.length} files and the history, nothing found`)
