import test from 'node:test'
import assert from 'node:assert/strict'
import {groupStockItems,stockLimitError} from '../src/components/stockListModel.js'
import {readFileSync} from 'node:fs'
test('stock list groups all items including unconfigured and unavailable ones',()=>{
 const items=[{public_id:'a',name:'Latte',category_public_id:'coffee'},{public_id:'b',name:'Cake'},{public_id:'c',name:'Mocha',category_public_id:'coffee',unavailable_branch_public_ids:['branch']}]
 const cats=[{public_id:'coffee',name:'Coffee'}]
 const groups=groupStockItems(items,cats,'','branch')
 assert.deepEqual(groups.map(g=>g.name),['Coffee','Uncategorized'])
 assert.equal(groups[0].items.length,2)
 assert.equal(groups[0].items[1].unavailable,true)
 assert.equal(groupStockItems(items,cats,'cake').length,1)
})
test('daily limits preserve already sold and reserved stock',()=>{
 assert.ok(stockLimitError('',0));assert.ok(stockLimitError(2,3));assert.ok(stockLimitError(2.5,0));assert.equal(stockLimitError(3,3),'');assert.equal(stockLimitError(0,0),'')
})
test('regular Digital Menu does not offer guided setup',()=>{
 const source=readFileSync(new URL('../src/components/QRMenuSection.jsx',import.meta.url),'utf8')
 assert.match(source,/const wizard=!!setup&&guided&&guideMode!==false/)
 assert.doesNotMatch(source,/>Guided setup<\/button>/)
})
