/* 月額・税込。出典：委託販売料金プラン。番号は同資料の貸出面に対応。 */
const SHELF_FACES = [
    [1,'左上段','天面',380,440],[2,'右上段','天面',380,440],
    [3,'左上段','側面',790,880],[4,'右上段','側面',790,880],
    [5,'左中段','側面',590,660],[6,'右中段','側面',590,660],
    [7,'左下段','側面',380,440],[8,'右下段','側面',380,440],
    [9,'左上段','背面',1450,1650],[10,'右上段','背面',1450,1650],
    [11,'左中段','背面',990,1100],[12,'右中段','背面',990,1100],
    [13,'左下段','背面',380,440],[14,'右下段','背面',380,440],
    [15,'左上段','水平面',1450,1650],[16,'右上段','水平面',1450,1650]
];
const FACE_REQUIREMENTS = {
    1:{ids:[3,9],mode:'all'},2:{ids:[4,10],mode:'all'},
    15:{ids:[5,11],mode:'all'},16:{ids:[6,12],mode:'all'}
};
const FACE_USAGE = {1:'吊り下げ専用・上置き不可',2:'吊り下げ専用・上置き不可',15:'棚板に置く専用・吊り下げ不可',16:'棚板に置く専用・吊り下げ不可'};
const SHELF_DIMENSIONS = {small:{width:700,depth:350},large:{width:900,depth:450}};
function faceDimensions(size,id) {
    const {width,depth} = SHELF_DIMENSIONS[size];
    const face = SHELF_FACES.find(face => face[0] === id);
    if (face[2] === '天面' || face[2] === '水平面') return `約 幅${width/2} × 奥行${depth}mm`;
    const row = Math.floor((id-(face[2] === '側面' ? 3 : 9))/2);
    const bottom = (2-row)*350;
    return `約 ${face[2] === '側面' ? '奥行'+depth : '幅'+width/2} × 高さ350mm（床から${bottom}〜${bottom+350}mm）`;
}
function faceAllowed(id, selected) {
    const rule = FACE_REQUIREMENTS[id];
    return !rule || (rule.mode === 'all' ? rule.ids.every(required => selected.has(required)) : rule.ids.some(required => selected.has(required)));
}
function normalizeFaces(selected) {
    const result = new Set([...selected].filter(id => SHELF_FACES.some(face => face[0] === id)));
    for (const id of Object.keys(FACE_REQUIREMENTS)) {
        if (!faceAllowed(id,result)) result.delete(Number(id));
    }
    return result;
}
function calculateShelf(size, selected, sales) {
    const faces = normalizeFaces(selected);
    const rent = SHELF_FACES.filter(face => faces.has(face[0])).reduce((sum,face) => sum + face[size === 'large' ? 4 : 3],0);
    return {faces,rent,firstFee:sales * 0.30,regularFee:sales * 0.25};
}
if (typeof document !== 'undefined') {
    const yen = value => `${value.toLocaleString('ja-JP',{maximumFractionDigits:2})}円`;
    const circled = id => String.fromCodePoint(0x245f + id);
    let selected = new Set();
    let size = 'small';
    let planText = '';
    const groups = document.getElementById('face-groups');
    const shelfPicker = document.getElementById('choose-shelf');
    const review = document.getElementById('review-shelf-plan');
    const contactLink = document.getElementById('contact-shelf-plan');
    const contactHint = document.getElementById('contact-shelf-hint');
    const salesInput = document.getElementById('monthly-sales');
    const savedPlan = history.state?.shelfPlan;
    let shelves = [];
    let reviewedPlan = '';
    let currentPlan = '';
    const activeShelf = () => shelves.find(shelf => shelf.id === shelfPicker.value && shelf.status!=='満室');
    const blockedStatus = (shelf,id) => {
        if(!shelf)return '';
        const availability=shelf.faces?.[id] ?? (shelf.status==='満室' ? '利用中' : shelf.status==='空きあり' ? '空きあり' : '確認中');
        return availability==='空きあり' ? '' : availability;
    };
    for (const type of ['天面','側面','背面','水平面']) {
        const fieldset = document.createElement('fieldset');
        fieldset.className = 'face-group';
        const legend = document.createElement('legend');
        legend.textContent = type;
        fieldset.append(legend);
        const grid = document.createElement('div');
        grid.className = 'face-grid';
        for (const face of SHELF_FACES.filter(face => face[2] === type)) {
            const label = document.createElement('label');
            label.className = 'face-option';
            const id = face[0];
            const rule = FACE_REQUIREMENTS[id];
            const requirement = rule ? `${rule.ids.map(circled).join(rule.mode === 'all' ? ' と ' : ' または ')}${rule.mode === 'all' ? 'の両方' : ''}の選択が必要` : '';
            label.innerHTML = `<input type="checkbox" value="${id}"><span>${circled(id)} ${face[1]}${FACE_USAGE[id] ? `<small class="face-usage">${FACE_USAGE[id]}</small>` : ''}<small class="face-dimension"></small><span class="face-price"></span>${requirement ? `<small>${requirement}</small>` : ''}</span>`;
            label.querySelector('input').dataset.requirement = requirement;
            label.querySelector('input').dataset.usage = FACE_USAGE[id] || '';
            label.querySelector('input').dataset.faceName = `${circled(id)} ${face[1]}・${face[2]}`;
            grid.append(label);
        }
        fieldset.append(grid);
        groups.append(fieldset);
    }
    function update() {
        const shelf = activeShelf();
        document.getElementById('shelf-controls').hidden = !shelf;
        document.getElementById('shelf-quote-controls').hidden = !shelf;
        document.getElementById('shelf-quote-placeholder').hidden = Boolean(shelf);
        if(!shelf){
            selected.clear();
            reviewedPlan=currentPlan=planText='';
            document.getElementById('quote').replaceChildren();
            document.getElementById('sales-quote').replaceChildren();
            for(const checkbox of groups.querySelectorAll('input')){
                checkbox.checked=false;
                checkbox.disabled=true;
            }
            review.disabled=true;
            contactLink.hidden=true;
            window.shelfState={size,selected:[]};
            window.dispatchEvent(new CustomEvent('shelf-state-change',{detail:window.shelfState}));
            return;
        }
        const input = salesInput;
        const sales = Number(input.value);
        const valid = input.value !== '' && input.validity.valid && Number.isFinite(sales) && Number.isInteger(sales);
        const shelfName = shelf.name;
        input.setAttribute('aria-invalid',String(!valid));
        document.getElementById('sales-error').textContent = valid ? '' : '売上は0〜1,000,000,000円の整数で入力してください。';
        const result = calculateShelf(size,new Set([...selected].filter(id=>!blockedStatus(shelf,id))),valid ? sales : 0);
        selected = result.faces;
        for (const checkbox of groups.querySelectorAll('input')) {
            const id = Number(checkbox.value);
            checkbox.checked = selected.has(id);
            const unavailable = blockedStatus(shelf,id);
            checkbox.dataset.unavailable = unavailable;
            checkbox.disabled = Boolean(unavailable) || !faceAllowed(id,selected);
            checkbox.closest('label').classList.toggle('face-occupied',unavailable==='利用中');
            const face = SHELF_FACES.find(face => face[0] === id);
            checkbox.closest('label').querySelector('.face-dimension').textContent = faceDimensions(size,id);
            const price = `${yen(face[size === 'large' ? 4 : 3])} / 月`;
            checkbox.closest('label').querySelector('.face-price').textContent = unavailable || price;
        }
        const names = SHELF_FACES.filter(face => selected.has(face[0])).map(face => `${circled(face[0])}${face[1]}・${face[2]}`);
        const dimensionNames = SHELF_FACES.filter(face => selected.has(face[0])).map(face => `${circled(face[0])}${face[1]}・${face[2]}：${faceDimensions(size,face[0])}`);
        document.getElementById('quote').innerHTML = `<p>${shelf ? shelfName : '棚は未選択'} · ${selected.size}面を選択</p><p class="quote-price">${yen(result.rent)}<small> / 月（税込）</small></p><div class="quote-row"><span>新規契約の初月</span><strong>棚代0円 ＋ 売上の30％</strong></div><div class="quote-row"><span>2か月目以降</span><strong>${yen(result.rent)} ＋ 売上の25％</strong></div><p class="selected-summary">${names.length ? names.join('、') : '一覧から利用する面を選んでください。'}</p>`;
        document.getElementById('sales-quote').innerHTML = !valid || !selected.size ? '' : `<div class="quote-row"><span>初月の手数料 / 差引額</span><strong>${yen(result.firstFee)} / ${yen(sales-result.firstFee)}</strong></div><div class="quote-row"><span>翌月以降の手数料</span><strong>${yen(result.regularFee)}</strong></div><div class="quote-row"><span>翌月以降の費用合計<br>棚代 ＋ 手数料</span><strong>${yen(result.rent+result.regularFee)}</strong></div><div class="quote-row"><span>翌月以降の差引額<br>売上 − 棚代 − 手数料</span><strong>${yen(sales-result.rent-result.regularFee)}</strong></div>`;
        document.getElementById('copy-plan').disabled = !selected.size || !valid;
        currentPlan=shelf && selected.size
            ? new URLSearchParams({shelf:shelf.id,faces:[...selected].sort((a,b)=>a-b).map(circled).join('・')}).toString()
            : '';
        if(currentPlan!==reviewedPlan)reviewedPlan='';
        review.disabled=!currentPlan;
        contactLink.hidden=!reviewedPlan;
        contactLink.href='contact.html?'+currentPlan+'#shelf-request';
        contactHint.textContent=reviewedPlan ? 'ここまでの操作で予約やメール送信は行われません。'
            : currentPlan ? '「利用内容を確認する」を押すと、問い合わせ文の作成に進めます。'
                : '希望する棚と利用面を選んでください。';
        document.getElementById('copy-status').textContent = '';
        planText = `委託棚の相談プラン（税込・参考）\n${shelfName}\n利用面と寸法の目安：\n${dimensionNames.join('\n')}\n月額棚代：${yen(result.rent)}\n初月：棚代0円＋販売手数料30％\n2か月目以降：棚代＋販売手数料25％\n想定月間売上：${yen(valid ? sales : 0)}\n初月手数料：${yen(result.firstFee)}\n翌月以降の棚代・手数料合計：${yen(result.rent+result.regularFee)}\n寸法には±10mm程度の誤差があります。空き状況・配置・契約条件は店舗に確認。`;
        window.shelfState = {size, shelfId:shelf?.id, selected:[...selected]};
        window.dispatchEvent(new CustomEvent('shelf-state-change',{detail:window.shelfState}));
    }
    groups.addEventListener('change',event => {
        if (!activeShelf() || !event.target.matches('input[type="checkbox"]') || event.target.disabled) return;
        const id = Number(event.target.value);
        event.target.checked ? selected.add(id) : selected.delete(id);
        update();
    });
    shelfPicker.addEventListener('change',() => {size=activeShelf()?.size??'small';update();});
    review.addEventListener('click',()=>{
        if(!currentPlan)return;
        reviewedPlan=currentPlan;
        update();
        const heading=document.getElementById('result-title');
        heading.scrollIntoView({block:'start'});
        heading.focus({preventScroll:true});
    });
    contactLink.addEventListener('click',()=>{
        if(!reviewedPlan)return;
        history.replaceState({...history.state,shelfPlan:{
            shelfId:shelfPicker.value,faces:[...selected],sales:salesInput.value,reviewedPlan
        }},'');
    });
    window.addEventListener('shelf-request-options',event=>{
        shelves=event.detail;
        for(const shelf of [...shelves].reverse()){
            const option=new Option(shelf.name+'（'+shelf.status+'）',shelf.id);
            option.disabled=shelf.status==='満室';
            shelfPicker.add(option);
        }
        if(savedPlan && shelves.some(shelf=>shelf.id===savedPlan.shelfId&&shelf.status!=='満室')){
            shelfPicker.value=savedPlan.shelfId;
            size=activeShelf().size;
            salesInput.value=savedPlan.sales;
            selected=new Set(savedPlan.faces);
            reviewedPlan=savedPlan.reviewedPlan;
        }
        update();
    });
    window.addEventListener('shelf-request-select',event=>{
        shelfPicker.value=event.detail;
        shelfPicker.dispatchEvent(new Event('change'));
    });
    document.getElementById('select-all').addEventListener('click',() => {if(!activeShelf())return;selected=new Set(SHELF_FACES.map(face=>face[0]));update();});
    document.getElementById('clear-faces').addEventListener('click',() => {selected.clear();update();});
    salesInput.addEventListener('input',update);
    document.getElementById('copy-plan').addEventListener('click',async () => {
        try {await navigator.clipboard.writeText(planText+(window.shelfProductsText || ''));document.getElementById('copy-status').textContent='コピーしました。お問い合わせ本文に貼り付けてご利用ください。';}
        catch {document.getElementById('copy-status').textContent='コピーできませんでした。表示された利用面と料金をお問い合わせ本文にご記入ください。';}
    });
    update();
}
