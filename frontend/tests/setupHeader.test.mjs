import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const source=readFileSync(new URL('../src/components/OwnerDashboard.jsx',import.meta.url),'utf8')
const css=readFileSync(new URL('../src/components/guided-setup.css',import.meta.url),'utf8')
test('all nine setup steps use a compact shared title independent of business name',()=>{
 const header=source.slice(source.indexOf('<header className="lt-setup-header">'),source.indexOf('<div className="lt-setup-body"'))
 assert.match(header, /\['Set up your loyalty card','Set up your team','Set up customer Wi-Fi','Set up Digital Billboard','Set up reservations','Set up your digital menu','Share your business QR','Get your free NFC tags','Setup complete'\]\[safeStep\]/)
 assert.match(header, /className="lt-setup-business-name"/)
 assert.doesNotMatch(header, /<h2>[^\n]*(business\?\.|user\?\.)/)
 assert.match(header, /role="progressbar"/)
 assert.match(css, /\.lt-setup-business-name\{[^}]*-webkit-line-clamp:2/)
})
