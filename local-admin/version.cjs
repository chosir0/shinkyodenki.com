const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const path=require('node:path');

module.exports=function serverVersion(){
    const hash=createHash('sha256');
    for(const file of ['server.mjs','rentals.mjs']){
        hash.update(readFileSync(path.join(__dirname,file)));
    }
    return hash.digest('hex');
};
