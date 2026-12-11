import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const source = readFileSync(new URL('../src/components/CustomerJoin.jsx', import.meta.url), 'utf8')
test('dashboard offers direct card recovery independently of digital menu', () => {
  assert.match(source, /!connectionVerified && businessInfo\?\.public_id && <ConnectExistingCard/)
  assert.doesNotMatch(source, /!connectionVerified && menuPublished && <a/)
  assert.match(source, /\/api\/v1\/public\/business\/\$\{encodeURIComponent\(slug\)\}\/card/)
  assert.match(source, /Verify & Connect/)
})
test('recovery submits email and OTP without invoking signup', () => {
  const form = source.slice(source.indexOf('function ConnectExistingCard'),source.indexOf('function CustomerJoin'))
  assert.match(form, /challenge_id: challenge, code/)
  assert.match(form, /onConnected\(data.token\)/)
  assert.doesNotMatch(form, /\/api\/v1\/join\//)
})
test('recovered sessions are program scoped and cannot fall back to legacy ids', () => {
  assert.match(source, /lt-dashboard-card:\$\{slug\}/)
  assert.match(source, /if \(!candidate.recoveryToken\) rememberJoinedCard/)
  const recovery = source.slice(source.indexOf('if (recoveryToken) {'),source.indexOf('// Try every existing scoped identifier'))
  assert.match(recovery, /Authorization: .Bearer \$\{recoveryToken\}/)
  assert.match(recovery, /retryable\(\)\s*return/)
  assert.match(source, /removeItem\(dashboardRecoveryKey\(businessSlug\)\)/)
})
