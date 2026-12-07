import * as THREE from '/vendor/three.module.js';
import {OrbitControls} from '/vendor/OrbitControls.js';
import {SHELVES,FACE_STATUSES,summarizeFaces,availabilityRows} from '/shared.js';
import {initRentalView} from '/rental-view.js';

const token=document.querySelector('meta[name=admin-token]').content;
const $=id=>document.getElementById(id);
const faceNames=['左上段・天面','右上段・天面','左上段・側面','右上段・側面','左中段・側面','右中段・側面','左下段・側面','右下段・側面','左上段・背面','右上段・背面','左中段・背面','右中段・背面','左下段・背面','右下段・背面','左・水平面','右・水平面'];
const circle=id=>String.fromCodePoint(0x245f+id);
const colors={'空きあり':0x54ad7c,'利用中':0xcf665c,'確認中':0x8e99a3};
let remote,rows=[],selected='large-a',activeFace=1,baseline='',busy=false;
let discardAction;
let rentalFaces=[];
let occupiedShelves=new Map();
let renderer,scene,camera,controls,mode='all',ready=false;
const groups=new Map();let faceButtons=[],tagButtons=[];
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const current=()=>rows.find(row=>row.id===selected);
function occupantNames(shelfId,faceId){
    const rentals=occupiedShelves.get(shelfId)??[];
    return [...new Set(rentals.filter(rental=>faceId===undefined||rental.faces.includes(faceId)).map(rental=>rental.customer))];
}
function faceCaption(shelfId,faceId){
    const names=occupantNames(shelfId,faceId);
    return circle(faceId)+' '+faceNames[faceId-1]+(names.length?' ／ '+names.join('、'):'');
}
function renderShelfAssignments(day){
    const section=$('shelf-assignments');
    const grid=$('shelf-assignment-grid');
    section.hidden=!day;
    grid.replaceChildren();
    if(!day)return;

    for(const shelf of SHELVES){
        const card=document.createElement('section');
        card.className='shelf-assignment-card';
        const heading=document.createElement('h4');
        heading.textContent=shelf.name;
        card.append(heading);
        const list=document.createElement('ul');
        for(let id=1;id<=16;id++){
            const names=occupantNames(shelf.id,id);
            if(!names.length)continue;
            const item=document.createElement('li');
            const button=document.createElement('button');
            button.type='button';
            button.textContent=circle(id)+' '+faceNames[id-1];
            button.setAttribute('aria-label',shelf.name+' '+faceCaption(shelf.id,id)+'を3D図で表示');
            button.addEventListener('click',()=>{
                if(!selectShelf(shelf.id,true,[id]))return;
                $('shelf-assignment-selection').textContent=shelf.name+' ／ '+faceCaption(shelf.id,id);
                const viewer=$('viewer');
                viewer.scrollIntoView({block:'center'});
                viewer.focus({preventScroll:true});
            });
            const occupants=document.createElement('strong');
            occupants.textContent=names.join('、');
            item.append(button,occupants);
            list.append(item);
        }
        const unspecified=[...new Set((occupiedShelves.get(shelf.id)??[]).filter(rental=>!rental.faces.length).map(rental=>rental.customer))];
        if(unspecified.length){
            const item=document.createElement('li');
            item.textContent='利用面未特定：'+unspecified.join('、');
            list.append(item);
        }
        if(list.childElementCount)card.append(list);
        else {
            const empty=document.createElement('p');
            empty.textContent='該当する契約なし';
            card.append(empty);
        }
        grid.append(card);
    }
}
function showOccupants(day,rentals){
    occupiedShelves=new Map();
    for(const rental of rentals){
        if(!rental.shelfId)continue;
        if(!occupiedShelves.has(rental.shelfId))occupiedShelves.set(rental.shelfId,[]);
        occupiedShelves.get(rental.shelfId).push(rental);
    }
    const caption=$('shelf-occupants-date');
    caption.textContent=day?day+' の契約期間内の委託者':'';
    caption.hidden=!day;
    $('shelf-assignment-selection').textContent='';
    renderShelfAssignments(day);
    render();
}
const payload=()=>({shelves:rows.map(row=>({id:row.id,status:summarizeFaces(row.faces),updatedAt:row.updatedAt,faces:{...row.faces}}))});
const dirty=()=>JSON.stringify(payload())!==baseline;
function notice(message,error=false){$('operation-status').textContent=message;$('operation-status').classList.toggle('error',error);}
async function api(endpoint,body,signal){
    const response=await fetch('/api/'+endpoint,{method:body?'POST':'GET',headers:{'X-Admin-Token':token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal});
    const data=await response.json();if(!response.ok)throw Error(data.error||'処理できませんでした。');return data;
}
function adopt(state){
    remote=state;
    rows=availabilityRows(state.data).map(row=>({...row,faces:row.faces||Object.fromEntries(Array.from({length:16},(_,i)=>[i+1,row.status==='空きあり'?'空きあり':row.status==='満室'?'利用中':'確認中'])),legacy:!row.faces&&row.status==='一部利用中'}));
    baseline=JSON.stringify(payload());render();
}
function showGit(){
    $('git-state').textContent=`ブランチ：${remote.branch||'未選択'}\n最新コミット：${remote.commit}\n画面上の未保存変更：${dirty()?'あり':'なし'} ／ ファイルの未コミット変更：${remote.dirty?'あり':'なし'}\nGitHubへの未送信コミット：${remote.pending===null?'取得できません':remote.pending+'件'}`;
}
function render(){
    const row=current();if(!row)return;
    $('selected-title').textContent=row.name+' の面別状況';
    $('aggregate').textContent=summarizeFaces(row.faces);
    $('updated-at').value=row.updatedAt||'';
    $('counts').textContent=FACE_STATUSES.map(status=>`${status} ${Object.values(row.faces).filter(v=>v===status).length}面`).join(' ／ ');
    $('quick-face').textContent=faceCaption(row.id,activeFace);$('quick-status').value=row.faces[activeFace];
    $('legacy-note').textContent=row.legacy?'以前は棚全体の「一部利用中」だけが記録されていました。面ごとの状況は推測せず、確認中として表示しています。':'';
    const tabs=$('shelf-tabs');tabs.replaceChildren();
    for(const item of rows){const button=document.createElement('button');button.className=item.id===selected?'active':'';button.setAttribute('aria-pressed',String(item.id===selected));const name=document.createElement('strong');name.textContent=item.name;const status=document.createElement('small');status.textContent=summarizeFaces(item.faces);button.append(name,status);
        const names=occupantNames(item.id);
        if(names.length){
            const occupants=document.createElement('small');
            occupants.className='shelf-occupants';
            occupants.textContent=names.join('、');
            button.append(occupants);
        }
        button.addEventListener('click',()=>selectShelf(item.id,true));tabs.append(button);
    }
    const unassigned=[...new Set((occupiedShelves.get(row.id)??[]).filter(rental=>!rental.faces.length).map(rental=>rental.customer))];
    $('shelf-unassigned').hidden=!unassigned.length;
    $('shelf-unassigned').textContent=unassigned.length?'利用面未特定の委託者：'+unassigned.join('、'):'';
    const editor=$('face-editor');editor.replaceChildren();
    for(let id=1;id<=16;id++){
        const label=document.createElement('label');label.className='face-field';label.dataset.status=row.faces[id];
        const title=document.createElement('strong');title.textContent=circle(id)+' '+faceNames[id-1];label.append(title);
        const dimensions=document.createElement('small');const size=row.size==='large'?450:350;dimensions.textContent=id<3||id>14?`幅${size} × 奥行${size}mm`:`${id<9?'奥行':'幅'}${size} × 高さ350mm`;label.append(dimensions);
        const names=occupantNames(row.id,id);
        if(names.length){
            const occupants=document.createElement('small');
            occupants.className='face-occupants';
            occupants.textContent=names.join('、');
            label.append(occupants);
        }
        const select=document.createElement('select');select.setAttribute('aria-label',row.name+' '+circle(id)+' '+faceNames[id-1]);
        for(const status of FACE_STATUSES)select.add(new Option(status,status));select.value=row.faces[id];
        select.addEventListener('focus',()=>{activeFace=id;paint();$('quick-face').textContent=faceCaption(row.id,id);$('quick-status').value=current().faces[id];});
        select.addEventListener('change',()=>{if(busy)return;row.faces[id]=select.value;row.updatedAt=today();row.legacy=false;render();});label.append(select);editor.append(label);
    }
    showGit();paint();
}
function selectShelf(id,focus=false,faces=[]){
    if(busy||!rows.some(row=>row.id===id))return false;
    selected=id;activeFace=faces[0]??1;rentalFaces=faces;
    $('rental-selection').hidden=true;
    $('shelf-assignment-selection').textContent='';
    render();if(focus)setCamera('selected');return true;
}
function paint(){
    if(!ready)return;
    for(const row of rows){const entry=groups.get(row.id);if(!entry)continue;
        entry.group.visible=mode==='all'||row.id===selected;
        for(const face of entry.faces){
            const status=row.faces[face.id];
            const highlighted=row.id===selected&&rentalFaces.includes(face.id);
            face.mesh.material.color.setHex(highlighted?0x8340ba:colors[status]);
            face.mesh.material.opacity=highlighted?.85:row.id===selected?.55:.3;
            face.border.material.color.setHex(highlighted?0x642b91:row.id===selected&&face.id===activeFace?0x153e25:colors[status]);
        }
    }
    $('face-labels').replaceChildren();faceButtons=[];tagButtons=[];
    for(const shelf of SHELVES){
        const entry=groups.get(shelf.id);if(!entry||!entry.group.visible)continue;
        const tag=document.createElement('button');tag.className='shelf-label';tag.textContent=shelf.name;
        const names=occupantNames(shelf.id);
        if(names.length){
            const occupants=document.createElement('span');
            occupants.className='shelf-label-occupants';
            occupants.textContent=names.join('、');
            tag.title=shelf.name+' ／ '+occupants.textContent;
            tag.append(occupants);
        }
        tag.addEventListener('click',()=>selectShelf(shelf.id,true));$('face-labels').append(tag);tagButtons.push({button:tag,point:new THREE.Vector3(entry.x,1200,0)});
    }
    if($('show-numbers').checked){
        const entry=groups.get(selected);
        for(const face of entry.faces){
            const button=document.createElement('button');
            button.className='face-label';
            button.textContent=circle(face.id);
            button.title=faceCaption(selected,face.id)+' ／ '+current().faces[face.id];
            button.setAttribute('aria-label',button.title);
            const names=occupantNames(selected,face.id);
            if(mode!=='all'&&names.length){
                const occupants=document.createElement('span');
                occupants.className='face-label-occupants';
                occupants.textContent=names.join('、');
                button.append(occupants);
            }
            button.addEventListener('click',()=>{
                activeFace=face.id;
                $('shelf-assignment-selection').textContent=current().name+' ／ '+faceCaption(selected,face.id);
                render();
            });
            $('face-labels').append(button);
            faceButtons.push({button,point:face.point.clone().add(new THREE.Vector3(entry.x,0,0))});
        }
    }
}
function setCamera(next){if(!ready)return;mode=next;
    const x=groups.get(selected).x;
    if(next==='all'){controls.target.set(0,500,0);camera.position.set(0,1450,Math.max(2800,4500/(camera.aspect*.65)));$('show-numbers').checked=false;}
    else if(next==='top'){controls.target.set(x,500,0);camera.position.set(x,2700,1);$('show-numbers').checked=true;}
    else if(next==='front'){controls.target.set(x,525,0);camera.position.set(x,525,2500);$('show-numbers').checked=true;}
    else{controls.target.set(x,525,0);camera.position.set(x+1000,1200,1800);$('show-numbers').checked=true;}
    controls.update();paint();
}
async function loadGeometry(file){
    const response=await fetch('/models/'+file);if(!response.ok)throw Error('棚モデルを取得できません。');const buffer=await response.arrayBuffer();const header=new Uint32Array(buffer,0,2);if(buffer.byteLength!==8+(header[0]+header[1])*4)throw Error('棚モデルの形式が不正です。');
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(buffer,8,header[0]),3));geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(buffer,8+header[0]*4,header[1]),1));geometry.computeVertexNormals();return geometry;
}
async function init3D(){
    try{
        const viewport=$('viewer');renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setClearColor(0xedf3ef,1);viewport.prepend(renderer.domElement);
        scene=new THREE.Scene();camera=new THREE.PerspectiveCamera(40,1,1,30000);controls=new OrbitControls(camera,renderer.domElement);controls.enablePan=true;controls.minDistance=700;controls.maxDistance=15000;
        scene.add(new THREE.HemisphereLight(0xffffff,0x829489,2.4));const light=new THREE.DirectionalLight(0xffffff,3);light.position.set(1000,2500,3000);scene.add(light);
        const geometry=await Promise.all([loadGeometry('small.bin'),loadGeometry('large-1050.bin')]);
        let cursor=-2150;
        for(const shelf of SHELVES){
            const width=shelf.size==='large'?900:700,depth=shelf.size==='large'?450:350,x=cursor+width/2;cursor+=width+100;
            const group=new THREE.Group();group.position.x=x;scene.add(group);const mesh=new THREE.Mesh(geometry[shelf.size==='large'?1:0],new THREE.MeshStandardMaterial({color:0x758079,roughness:.8,metalness:.15,side:THREE.DoubleSide}));mesh.userData.shelf=shelf.id;group.add(mesh);
            const faces=[];
            function face(id,w,h,position,rotation,point=position){
                const mesh=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({color:0x8e99a3,transparent:true,opacity:.4,side:THREE.DoubleSide,depthWrite:false}));mesh.position.set(...position);mesh.rotation.set(...rotation);mesh.userData={shelf:shelf.id,face:id};group.add(mesh);
                const border=new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry),new THREE.LineBasicMaterial({color:0x8e99a3}));border.position.copy(mesh.position);border.rotation.copy(mesh.rotation);group.add(border);faces.push({id,mesh,border,point:new THREE.Vector3(...point)});
            }
            for(const [id,px]of [[1,-width/4],[2,width/4]])face(id,width/2,depth,[px,1056,0],[-Math.PI/2,0,0]);
            for(let row=0;row<3;row++){const y=875-row*350;
                face(3+row*2,depth,350,[-width/2-6,y,0],[0,Math.PI/2,0]);face(4+row*2,depth,350,[width/2+6,y,0],[0,Math.PI/2,0]);
                face(9+row*2,width/2,350,[-width/4,y,-depth/2-6],[0,0,0]);face(10+row*2,width/2,350,[width/4,y,-depth/2-6],[0,0,0]);
            }
            face(15,width/2,depth,[-width/4,358,0],[-Math.PI/2,0,0],[-width/4,363,depth*.32]);face(16,width/2,depth,[width/4,358,0],[-Math.PI/2,0,0],[width/4,363,depth*.32]);groups.set(shelf.id,{x,group,faces});
        }
        ready=true;
        new ResizeObserver(()=>{const w=viewport.clientWidth,h=viewport.clientHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();if(mode==='all')setCamera('all');}).observe(viewport);
        const v=new THREE.Vector3();renderer.setAnimationLoop(()=>{if(document.hidden)return;renderer.render(scene,camera);for(const item of [...tagButtons,...faceButtons]){v.copy(item.point).project(camera);item.button.style.visibility=v.z>-1&&v.z<1&&Math.abs(v.x)<1&&Math.abs(v.y)<1?'visible':'hidden';item.button.style.left=(v.x+1)*viewport.clientWidth/2+'px';item.button.style.top=(1-v.y)*viewport.clientHeight/2+'px';}});
        const raycaster=new THREE.Raycaster();let start;
        renderer.domElement.addEventListener('pointerdown',event=>{start=[event.clientX,event.clientY];});renderer.domElement.addEventListener('pointerup',event=>{if(busy||!start||Math.hypot(start[0]-event.clientX,start[1]-event.clientY)>5)return;const r=renderer.domElement.getBoundingClientRect();raycaster.setFromCamera(new THREE.Vector2((event.clientX-r.left)/r.width*2-1,-(event.clientY-r.top)/r.height*2+1),camera);const hits=raycaster.intersectObjects([...groups.values()].filter(entry=>entry.group.visible).flatMap(entry=>entry.group.children.filter(object=>object.isMesh)));if(hits.length){const data=hits[0].object.userData;if(data.shelf!==selected)selectShelf(data.shelf,true);if(data.face){activeFace=data.face;render();}}});
        $('viewer-note').textContent='棚を選ぶと拡大できます。番号を押して編集する面を選択してください。';setCamera('all');
    }catch(error){$('viewer-note').textContent='3D表示を利用できません。下の棚選択と面別入力で管理できます。';console.error(error);}
}
async function operation(action){
    if(busy)return;busy=true;document.querySelectorAll('button,input,select').forEach(input=>input.disabled=true);notice('処理しています…');
    try{await action();}catch(error){notice(error.message,true);}finally{busy=false;document.querySelectorAll('button,input,select').forEach(input=>input.disabled=false);}
}
async function save(){const data=payload();availabilityRows(data);const result=await api('save',{revision:remote.revision,data});adopt(result.state);return result;}
function afterDiscard(action){if(!dirty()){action();return;}discardAction=action;$('discard-box').hidden=false;$('discard-box').scrollIntoView({block:'center'});}
$('discard-confirm').addEventListener('click',()=>{const action=discardAction;discardAction=null;$('discard-box').hidden=true;action?.();});
$('discard-cancel').addEventListener('click',()=>{discardAction=null;$('discard-box').hidden=true;});
$('reload').addEventListener('click',()=>afterDiscard(()=>operation(async()=>{adopt(await api('state'));notice('ファイルから読み直しました。');})));
$('updated-at').addEventListener('change',()=>{current().updatedAt=$('updated-at').value||null;render();});
$('today').addEventListener('click',()=>{current().updatedAt=today();render();});
$('apply-bulk').addEventListener('click',()=>{current().faces=Object.fromEntries(Array.from({length:16},(_,i)=>[i+1,$('bulk-status').value]));current().updatedAt=today();current().legacy=false;render();notice('画面上で変更しました。確認後に保存してください。');});
$('apply-face').addEventListener('click',()=>{current().faces[activeFace]=$('quick-status').value;current().updatedAt=today();current().legacy=false;render();});
document.querySelectorAll('[data-camera]').forEach(button=>button.addEventListener('click',()=>setCamera(button.dataset.camera)));
$('show-numbers').addEventListener('change',paint);
$('save').addEventListener('click',()=>operation(async()=>notice((await save()).message)));
$('commit').addEventListener('click',()=>operation(async()=>{const message=$('commit-message').value.trim();if(!message)throw Error('変更内容の説明を入力してください。');await save();const result=await api('commit',{revision:remote.revision,message});adopt(result.state);notice(result.message);}));
$('push').addEventListener('click',()=>operation(async()=>{if(dirty())throw Error('画面に未保存の変更があります。先に保存・コミットしてください。');const result=await api('push',{revision:remote.revision});adopt(result.state);notice(result.message);}));
$('shutdown').addEventListener('click',()=>afterDiscard(()=>operation(async()=>{const result=await api('shutdown',{});notice(result.message);document.querySelector('main').inert=true;})));
window.addEventListener('beforeunload',event=>{if(rows.length&&dirty()){event.preventDefault();event.returnValue='';}});
initRentalView({
    today: today(),
    showOccupants,
    load: () => api('rentals',undefined,AbortSignal.timeout(18000)),
    create: revision => api('rentals/create',{revision}),
    save: rental => api('rentals/save',rental),
    sync: request => api('rentals/drive',request),
    async download() {
        const response = await fetch('/api/rentals/excel',{headers:{'X-Admin-Token':token}});
        if (!response.ok) throw Error('Excelをダウンロードできませんでした。');
        return response.blob();
    },
    locate(rental) {
        if (!selectShelf(rental.shelfId, true, rental.faces)) return false;
        const selection = $('rental-selection');
        const numbers = rental.faces.map(circle).join('・');
        selection.textContent = rental.customer + ' ／ ' + rental.location +
            (numbers ? ' ／ 利用面 ' + numbers + '（紫色）' : ' ／ 利用面を特定できません');
        selection.hidden = false;
        $('shelf-view').scrollIntoView({block:'start'});
        return true;
    }
});
try{adopt(await api('state'));await init3D();}catch(error){notice(error.message,true);$('viewer-note').textContent='管理データを読み込めませんでした。管理画面を起動し直してください。';}
