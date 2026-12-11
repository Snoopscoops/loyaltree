import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const css = readFileSync(new URL('../src/components/customer-directory-v2.css', import.meta.url), 'utf8')
test('customer directory avoids cramped three-column service tiles', () => {
  assert.doesNotMatch(css, /grid-template-columns:\s*repeat\(3,/)
  assert.match(css, /grid-template-columns:\s*repeat\(2,minmax\(0,1fr\)\)/)
  assert.match(css, /:last-child:nth-child\(odd\)\s*\{\s*grid-column:\s*1\s*\/\s*-1/)
})
test('service link and reservation share size and typography without wrapping words', () => {
  assert.match(css, /\.lt-directory-actions > \.lt-directory-tile,\s*\.lt-directory-v2 \.lt-directory-actions \.lt-nb-entry\s*\{\s*min-height: 110px/)
  assert.match(css, /\.lt-directory-actions \.lt-nb-entry-copy strong\s*\{[\s\S]*?word-break: normal/)
  assert.match(css, /\.lt-directory-actions \.lt-nb-chevron\s*\{\s*display: none !important/)
  assert.match(css, /:has\(\.lt-nb-entry\[aria-expanded=true\],\.lt-nb-receipt-summary\)\s*\{\s*grid-column: 1 \/ -1/)
})

test('customer dashboard keeps the primary card button without a duplicate rewards tile', () => {
  const source = readFileSync(new URL('../src/components/CustomerJoin.jsx', import.meta.url), 'utf8')
  assert.match(source, />View my card<\/a>/)
  assert.doesNotMatch(source, />My rewards<\/strong>/)
  assert.match(source, />Order now<\/strong>/)
  assert.match(source, />Activity<\/strong>/)
})
