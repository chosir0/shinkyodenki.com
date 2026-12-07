import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createAdminServer,DATA_FILE} from './server.mjs';
const exec=promisify(execFile);

test('local API blocks other origins, rejects conflicts, and commits only availability data',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'shelf-admin-test-'));
    const git=async args=>(await exec('git',args,{cwd:root,windowsHide:true})).stdout.trim();
    let app;
    try{
        await git(['init','--initial-branch=main']);await git(['config','user.name','Shelf Admin Test']);await git(['config','user.email','test@example.invalid']);
        await fs.mkdir(path.join(root,'akiba_audio_parts'));
        const initial={shelves:['large-a','large-b','small-a','small-b','small-c'].map(id=>({id,status:'確認中',updatedAt:null}))};
        await fs.writeFile(path.join(root,DATA_FILE),JSON.stringify(initial));await fs.writeFile(path.join(root,'other.txt'),'base');
        await git(['add','.']);await git(['commit','-m','initial']);
        app=await createAdminServer({root,port:0});
        const html=await(await fetch(app.origin)).text();const token=html.match(/name="admin-token" content="([^"]+)"/)[1];
        const call=(name,input,origin=app.origin)=>fetch(app.origin+'/api/'+name,{method:input?'POST':'GET',headers:{'X-Admin-Token':token,...(input?{'Content-Type':'application/json','Origin':origin}:{})},body:input?JSON.stringify(input):undefined});
        assert.equal((await fetch(app.origin+'/api/state')).status,403);
        assert.equal((await call('save',{},'https://example.invalid')).status,403);
        assert.equal((await fetch(app.origin+'/server.mjs')).status,404);
        let state=await(await call('state')).json();
        const faces=Object.fromEntries(Array.from({length:16},(_,i)=>[i+1,i===0?'利用中':'空きあり']));
        const data=structuredClone(initial);data.shelves[0]={id:'large-a',status:'一部利用中',updatedAt:'2026-11-09',faces};
        const saved=await call('save',{revision:state.revision,data});assert.equal(saved.status,200);state=(await saved.json()).state;
        assert.equal((await call('save',{revision:'stale',data})).status,409);
        await fs.writeFile(path.join(root,'other.txt'),'unrelated staged work');await git(['add','other.txt']);
        const committed=await call('commit',{revision:state.revision,message:'Update availability'});assert.equal(committed.status,200);
        assert.equal(await git(['diff-tree','--no-commit-id','--name-only','-r','HEAD']),DATA_FILE);
        assert.equal(await git(['diff','--cached','--name-only']),'other.txt');
        assert.equal((await call('commit',{revision:'stale',message:'Wrong revision'})).status,409);
        const unchanged=await fs.readFile(path.join(root,DATA_FILE),'utf8');assert.equal(JSON.parse(unchanged).shelves.find(row=>row.id==='large-a').faces[1],'利用中');
        const remotePath=path.join(root,'remote.git');await git(['init','--bare',remotePath]);await git(['remote','add','origin',remotePath]);
        state=await(await call('state')).json();const pushed=await call('push',{revision:state.revision});assert.equal(pushed.status,200);
        const remoteHead=(await exec('git',['--git-dir',remotePath,'rev-parse','main'],{windowsHide:true})).stdout.trim();assert.equal(remoteHead,await git(['rev-parse','HEAD']));
        await git(['switch','-c','other-branch']);assert.equal((await call('push',{revision:state.revision})).status,409);
    }finally{
        if(app)await new Promise(resolve=>{app.server.close(resolve);app.server.closeAllConnections();});
        // Only the unique test directory created above is removed.
        const resolved=await fs.realpath(root);
        assert.equal(path.dirname(resolved).toLowerCase(),(await fs.realpath(os.tmpdir())).toLowerCase());
        assert(path.basename(resolved).startsWith('shelf-admin-test-'));
        await fs.rm(root,{recursive:true,force:true});
    }
});
