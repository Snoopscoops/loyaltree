export function groupStockItems(items=[],categories=[],query='',branch=''){
 const labels=new Map(categories.map(c=>[c.public_id,c.name]))
 const groups=new Map()
 const term=query.trim().toLowerCase()
 for(const item of items){
  const id=labels.has(item.category_public_id)?item.category_public_id:'uncategorized'
  const name=labels.get(id)||'Uncategorized'
  if(term&&!String(item.name||'').toLowerCase().includes(term)&&!name.toLowerCase().includes(term))continue
  if(!groups.has(id))groups.set(id,{id,name,items:[]})
  groups.get(id).items.push({...item,unavailable:item.is_available===false||(item.unavailable_branch_public_ids||[]).includes(branch)})
 }
 return [...groups.values()].sort((a,b)=>a.id==='uncategorized'?1:b.id==='uncategorized'?-1:a.name.localeCompare(b.name))
}
export function stockLimitError(value,used=0){
 if(String(value).trim()===''||!Number.isInteger(Number(value))||Number(value)<0||Number(value)>100000)return 'Enter a whole number from 0 to 100000.'
 if(Number(value)<used)return 'Daily limit cannot be lower than servings already sold or reserved.'
 return ''
}
