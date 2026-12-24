;(async()=>{
 const el=id=>document.getElementById(id)
 const norm=v=>String(v??'').normalize('NFKC').toLowerCase().replace(/[\s‐‑–−ー-]/g,'')
 const node=(tag,cls,text)=>{
  const e=document.createElement(tag)
  e.className=cls
  if(text!=null)e.textContent=text
  return e
 }
 let products=[],categories=[],parentId='',childId=''
 function showFilters(){
  const parents=categories.filter(c=>!c.parent)
  if(products.some(p=>!p.tags?.length))parents.push({id:'other',name:'その他'})
  const children=categories.filter(c=>c.parent===parentId&&parentId)
  function group(id,entries,value,select){
   const box=el(id)
   box.hidden=!entries.length
   box.replaceChildren()
   if(!entries.length)return
   box.append(node('span','filter-title',id==='topics'?'大分類':'小分類'))
   for(const c of [{id:'',name:'すべて'},...entries]){
    const b=node('button','',c.name)
    b.type='button'
    b.value=c.id
    b.setAttribute('aria-pressed',String(c.id===value))
    b.onclick=()=>{select(c.id);showFilters();render();Array.from(box.querySelectorAll('button')).find(x=>x.value===c.id)?.focus({preventScroll:true})}
    box.append(b)
   }
  }
  group('topics',parents,parentId,id=>{parentId=id;childId=''})
  group('subtopics',children,childId,id=>{childId=id})
 }
 function parts(p,detail=false){
  const shot=node('span','shot','写真準備中')
  if(p.image){
   const img=new Image()
   img.alt=p.name
   img.loading=detail?'eager':'lazy'
   img.onerror=()=>shot.replaceChildren('写真準備中')
   img.src=p.image
   shot.replaceChildren(img)
  }
  const caption=node('span','caption')
  const price=node('span','price',p.price==null?'価格未設定':'¥'+Number(p.price).toLocaleString('ja-JP'))
  if(p.price!=null)price.append(node('small','','税込'))
  const bottom=node('span','price-line')
  bottom.append(price,node('span','stock','在庫 '+(Number.isSafeInteger(p.stock)&&p.stock>=0?p.stock+'点':'n')))
  const name=node('strong','item-name',p.name)
  if(detail){name.id='itemTitle';caption.append(node('span','code',p.category||'その他'))}
  caption.append(node('span','code','No. '+p.code),name,bottom)
  return [shot,caption]
 }
 function card(p){
  const button=node('button','product')
  button.type='button'
  button.setAttribute('aria-haspopup','dialog')
  button.append(...parts(p))
  button.onclick=()=>{
   el('enlarged').replaceChildren(...parts(p,true))
   el('detail').showModal()
  }
  return button
 }
 function render(){
  const terms=el('lookup').value.normalize('NFKC').trim().split(/\s+/).map(norm)
  const results=products.filter(p=>{
   const words=[p.name,p.code,p.category].map(norm)
   const selected=childId||parentId
   const matches=selected==='other'?!p.tags?.length:!selected||p.tags?.includes(selected)
   return matches&&terms.every(t=>words.some(w=>w.includes(t)))
  })
  const sort=el('order').value
  if(sort==='code')results.sort((a,b)=>a.code.localeCompare(b.code))
  if(sort==='cheap'||sort==='expensive')results.sort((a,b)=>a.price==null||b.price==null?Number(a.price==null)-Number(b.price==null):(a.price-b.price)*(sort==='cheap'?1:-1))
  el('summary').replaceChildren(node('strong','',results.length),'件 ／ 全'+products.length+'件')
  el('catalog').replaceChildren(...results.map(card))
  el('empty').hidden=!!results.length
  el('empty').querySelector('p').textContent=products.length?'条件に合う商品がありません。':'ただいま商品情報を準備しています。'
  el('empty').querySelector('button').hidden=!products.length
 }
 try{
  const data=window.catalogPreview||await fetch('inventory.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json()})
  const today=new Date(Date.now()+32400000).toISOString().slice(0,10)
  products=data.items.filter(p=>!p.end||p.end>=today)
  const used=new Set(products.flatMap(p=>p.tags||[]))
  categories=(data.categories||[]).filter(c=>used.has(c.id))
  showFilters()
  el('lookup').oninput=el('order').onchange=render
  el('empty').querySelector('button').onclick=()=>{el('lookup').value='';parentId=childId='';showFilters();render();el('lookup').focus()}
  el('detail').onclick=e=>{if(e.target===el('detail'))el('detail').close()}
  render()
 }catch{
  el('summary').textContent='商品情報を読み込めませんでした。再読み込みしてください。'
 }
})()
