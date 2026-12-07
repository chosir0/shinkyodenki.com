const http=require('node:http');
const path=require('node:path');
const {spawn}=require('node:child_process');
const version=require('./version.cjs')();
const url='http://127.0.0.1:8787/';
function running(){return new Promise(resolve=>{
    const request=http.get(url,response=>{
        let body='';
        response.setEncoding('utf8');
        response.on('data',chunk=>{body+=chunk;});
        response.on('end',()=>{
            const token=body.match(/<meta name="admin-token" content="([a-f0-9]{64})">/)?.[1];
            resolve(response.statusCode===200&&token?{token,version:response.headers['x-shelf-admin-version']}:null);
        });
        response.on('error',()=>resolve(null));
    });
    request.setTimeout(1000,()=>request.destroy());request.on('error',()=>resolve(null));
});}
function shutdown(token){return new Promise((resolve,reject)=>{
    const request=http.request(new URL('api/shutdown',url),{
        method:'POST',headers:{Origin:new URL(url).origin,'X-Admin-Token':token,'Content-Type':'application/json'}
    },response=>{
        response.resume();
        response.on('end',()=>response.statusCode===200?resolve():reject(Error('The previous shelf admin is busy. Try again.')));
        response.on('error',reject);
    });
    request.setTimeout(3000,()=>request.destroy(Error('The previous shelf admin did not respond.')));
    request.on('error',reject);
    request.end('{}');
});}
(async()=>{
    const current=await running();
    if(current&&current.version!==version){
        await shutdown(current.token);
        for(let attempt=0;attempt<40;attempt++){
            if(!await running())break;
            await new Promise(resolve=>setTimeout(resolve,150));
        }
    }
    if(current?.version!==version)spawn(process.execPath,[path.join(__dirname,'server.mjs')],{detached:true,stdio:'ignore',windowsHide:true}).unref();
    for(let attempt=0;attempt<40;attempt++){
        if((await running())?.version===version){
            spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{detached:true,stdio:'ignore',windowsHide:true}).unref();
            console.log('Shelf admin: '+url);return;
        }
        await new Promise(resolve=>setTimeout(resolve,150));
    }
    throw Error('Could not start the shelf admin. Check Node.js and local port 8787.');
})().catch(error=>{console.error(error.message);process.exitCode=1;});
