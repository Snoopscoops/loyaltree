import test from 'node:test'
import assert from 'node:assert/strict'
import {OWNER_SECTIONS,sectionForTab,missingDestinations} from '../src/components/ownerHomeNav.js'
import {ownerDashboardTab} from '../src/components/ownerDashboardDesign.js'
import {readFileSync} from 'node:fs'
const read=name=>readFileSync(new URL('../src/components/'+name,import.meta.url),'utf8')
test('sidebar has direct Customers and Stocks below Digital Menu; hidden tools keep routes',()=>{const customer=OWNER_SECTIONS.find(s=>s.id==='customers');assert.equal(customer.direct,true);assert.deepEqual(customer.items.map(i=>i.id),['customers']);const orders=OWNER_SECTIONS.find(s=>s.id==='orders').items.map(i=>i.id);assert.equal(orders[orders.indexOf('qrmenu')+1],'stocks');for(const id of ['scan','crm','retention','security','operations','walletqueue','advanced'])assert.ok(!OWNER_SECTIONS.flatMap(s=>s.items).some(i=>i.id===id));assert.equal(sectionForTab('retention').id,'home');assert.equal(ownerDashboardTab('stocks'),'stocks');assert.deepEqual(missingDestinations(),[]);assert.match(read('OwnerDashboard.jsx'),/setActiveTab\('retention'\)\}>Retention/);assert.match(read('OwnerDashboard.jsx'),/activeTab === 'stocks'/);assert.match(read('MenuDailyServings.jsx'),/limit.trim\(\)===''/)})
