import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {availabilityRows,summarizeFaces} from '../akiba_audio_parts/shelf-availability.v1.js';
import {createRentalSchedule, exportRentals, rentalState, saveRental, updateDriveCopy} from './rentals.mjs';
import serverVersion from './version.cjs';

const exec=promisify(execFile);
const uiRoot=path.dirname(fileURLToPath(import.meta.url));
const defaultRoot=path.dirname(uiRoot);
const version=serverVersion();
export const DATA_FILE='akiba_audio_parts/shelf-availability.json';
const hash=text=>createHash('sha256').update(text).digest('hex');
const fail=(message,status=400)=>Object.assign(new Error(message),{status});

export async function createAdminServer({root=defaultRoot,port=8787}={}) {
    root=await fs.realpath(root);
    const git=async args=>(await exec('git',args,{cwd:root,windowsHide:true,timeout:120000,maxBuffer:1024*1024})).stdout.trim();
    const gitRoot=await fs.realpath(await git(['rev-parse','--show-toplevel']));
    if(gitRoot.toLowerCase()!==root.toLowerCase())throw Error('管理対象はGitリポジトリのルートである必要があります。');
    const dataPath=path.join(root,DATA_FILE);
    const token=randomBytes(32).toString('hex');
    let locked=false;
    async function read(){const raw=await fs.readFile(dataPath,'utf8');const data=JSON.parse(raw);availabilityRows(data);return {data,revision:hash(raw)};}
    async function state(){
        const current=await read();
        const branch=await git(['branch','--show-current']);
        const dirty=await git(['status','--porcelain','--',DATA_FILE]);
        const commit=await git(['log','-1','--format=%h %s']);
        const upstream=await git(['rev-list','--left-right','--count','HEAD...@{upstream}']).catch(()=>null);
        const pending=upstream?Number(upstream.split(/\s+/)[0]):null;
        return {...current,branch,dirty:!!dirty,commit,pending};
    }
    const assets=new Map([
        ['/admin.js',path.join(uiRoot,'admin.js')],['/admin.css',path.join(uiRoot,'admin.css')],
        ['/rental-view.js',path.join(uiRoot,'rental-view.js')],
        ['/shared.js',path.join(root,'akiba_audio_parts/shelf-availability.v1.js')],
        ['/vendor/three.module.js',path.join(root,'akiba_audio_parts/vendor/three.module.js')],
        ['/vendor/OrbitControls.js',path.join(root,'akiba_audio_parts/vendor/OrbitControls.js')],
        ['/models/small.bin',path.join(root,'akiba_audio_parts/models/small.bin')],
        ['/models/large-1050.bin',path.join(root,'akiba_audio_parts/models/large-1050.bin')]
    ]);
    let origin;
    const server=http.createServer(async(req,res)=>{
        const send=(status,value,type='application/json; charset=utf-8')=>{
            res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Shelf-Admin-Version':version,'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});
            res.end(type.startsWith('application/json')?JSON.stringify(value):value);
        };
        try{
            if(req.headers.host!==new URL(origin).host)throw fail('ローカル管理画面からアクセスしてください。',403);
            const pathname=new URL(req.url,origin).pathname;
            if(pathname.startsWith('/api/')){
                const given=Buffer.from(String(req.headers['x-admin-token']||''));const expected=Buffer.from(token);
                if(given.length!==expected.length||!timingSafeEqual(given,expected))throw fail('管理画面を再読み込みしてください。',403);
                if(req.headers.origin&&req.headers.origin!==origin)throw fail('別のサイトからの操作は受け付けません。',403);
                if(req.method==='GET'&&pathname==='/api/state'){send(200,await state());return;}
                if(req.method==='GET'&&pathname==='/api/rentals'){send(200,await rentalState(root));return;}
                if(req.method==='GET'&&pathname==='/api/rentals/excel'){
                    send(200,await exportRentals(root),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');return;
                }
                if(req.method!=='POST'||req.headers.origin!==origin||!String(req.headers['content-type']).startsWith('application/json'))throw fail('不正なリクエストです。',403);
                if(locked)throw fail('別の保存・Git操作を処理中です。',409);
                locked=true;
                try{
                    let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>65536)throw fail('入力が大きすぎます。',413);}
                    const input=JSON.parse(body||'{}');
                    if(pathname==='/api/rentals/create'){
                        send(200,await createRentalSchedule(root,input.revision));
                    }else if(pathname==='/api/rentals/save'){
                        send(200,await saveRental(root,input));
                    }else if(pathname==='/api/rentals/drive'){
                        const filename=await updateDriveCopy(root,input);
                        send(200,{message:filename+' を保存しました。Google Driveの同期先を指定した場合は、Google Driveで反映を確認してください。'});
                    }else if(pathname==='/api/save'){
                        const current=await read();
                        if(input.revision!==current.revision)throw fail('ファイルが別の操作で更新されています。再読み込みしてから編集してください。',409);
                        const data={shelves:availabilityRows(input.data).map(row=>({id:row.id,status:row.faces?summarizeFaces(row.faces):row.status,updatedAt:row.updatedAt,...(row.faces?{faces:row.faces}:{})}))};
                        const text=JSON.stringify(data,null,2)+'\n';
                        if(hash(text)!==current.revision){
                            const temp=dataPath+'.'+randomBytes(6).toString('hex')+'.tmp';
                            try{await fs.writeFile(temp,text,{flag:'wx'});await fs.rename(temp,dataPath);}finally{await fs.unlink(temp).catch(()=>{});}
                        }
                        send(200,{message:'ローカルに保存しました。まだGitHubには反映されていません。',state:await state()});
                    }else if(pathname==='/api/commit'){
                        const current=await read();
                        if(input.revision!==current.revision)throw fail('保存後にファイルが変更されています。内容を再確認してください。',409);
                        if(!await git(['status','--porcelain','--',DATA_FILE])){send(200,{message:'空き状況ファイルに未コミットの変更はありません。',state:await state()});return;}
                        const message=typeof input.message==='string'?input.message.trim():'';
                        if(!message||message.length>200||/[\r\n\0]/.test(message))throw fail('コミットの説明は1〜200文字の1行で入力してください。');
                        // --only confines this commit to the data file, preserving other staged work.
                        await git(['commit','--only','-m',message,'--',DATA_FILE]);
                        send(200,{message:'空き状況ファイルだけをGitにコミットしました。',state:await state()});
                    }else if(pathname==='/api/push'){
                        const current=await state();
                        if(input.revision!==current.revision||current.dirty)throw fail('先に空き状況を保存してコミットしてください。',409);
                        if(current.branch!=='main')throw fail('mainブランチでのみ公開できます。ブランチを確認してください。',409);
                        await git(['push','origin','main']);
                        send(200,{message:'GitHubへプッシュしました。Cloudflareの反映をお待ちください。',state:await state()});
                    }else if(pathname==='/api/shutdown'){
                        send(200,{message:'管理サーバーを終了しました。このタブを閉じてください。'});server.close();
                    }else throw fail('Not found',404);
                }finally{locked=false;}
                return;
            }
            if(req.method!=='GET')throw fail('Not allowed',405);
            if(pathname==='/'){
                const html=(await fs.readFile(path.join(uiRoot,'index.html'),'utf8')).replace('__ADMIN_TOKEN__',token);
                send(200,html,'text/html; charset=utf-8');return;
            }
            const file=assets.get(pathname);if(!file)throw fail('Not found',404);
            const types={'.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.bin':'application/octet-stream'};
            send(200,await fs.readFile(file),types[path.extname(file)]||'application/octet-stream');
        }catch(error){send(error.status||400,{error:error.message});}
    });
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
    origin=`http://127.0.0.1:${server.address().port}`;
    return {server,origin};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
    createAdminServer().then(({origin})=>console.log(`Shelf admin: ${origin}`)).catch(error=>{console.error(error.code==='EADDRINUSE'?'管理画面は起動済みです。http://127.0.0.1:8787/ を開いてください。':error.message);process.exitCode=1;});
}
