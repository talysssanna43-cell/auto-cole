const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {FUCHSIA,normalizeColors}=require('./_lib/brand-colors.cjs');
function build(root=path.resolve(__dirname,'..')){
    const files=[];
    const scan=dir=>{if(!fs.existsSync(path.join(root,dir)))return;for(const item of fs.readdirSync(path.join(root,dir),{withFileTypes:true})){
        const relative=path.join(dir,item.name);if(item.isDirectory())scan(relative);else if(/\.(css|js|cjs)$/.test(item.name))files.push(relative);
    }};
    for(const dir of ['assets/css','assets/js','scripts'])scan(dir);
    const pages=fs.readdirSync(root).filter(name=>name.endsWith('.html'));files.push(...pages);
    const functionDir=path.join(root,'netlify/functions');
    if(fs.existsSync(functionDir))for(const file of fs.readdirSync(functionDir).filter(name=>name.endsWith('.js'))){
        const relative=path.join('netlify/functions',file),source=fs.readFileSync(path.join(root,relative),'utf8');
        if(source.includes('Content-Type')&&source.includes('text/html'))files.push(relative);
    }
    let sourcesChanged=0;
    for(const file of files){const filename=path.join(root,file),before=fs.readFileSync(filename,'utf8'),after=normalizeColors(before);if(before!==after){fs.writeFileSync(filename,after);sourcesChanged++;}}
    // The homepage also has an older, independently bundled stylesheet. Keep
    // fonts, icons, layout and URLs intact, and replace its immutable URL.
    const bundles=new Map();
    for(const page of pages){const filename=path.join(root,page),html=fs.readFileSync(filename,'utf8');
        for(const match of html.matchAll(/\/assets\/performance\/home-[a-f0-9]{12}\.css/g)){
            const href=match[0];if(bundles.has(href))continue;
            const source=fs.readFileSync(path.join(root,href),'utf8'),updated=normalizeColors(source);
            if(source===updated){bundles.set(href,href);continue;}
            const hash=crypto.createHash('sha256').update(updated).digest('hex').slice(0,12);
            const target='/assets/performance/home-'+hash+'.css';fs.writeFileSync(path.join(root,target),updated);bundles.set(href,target);
        }
    }
    let pagesChanged=0;
    for(const page of pages){const filename=path.join(root,page),source=fs.readFileSync(filename,'utf8');let updated=source;
        for(const [before,after]of bundles)if(before!==after)updated=updated.replaceAll(before,after);
        if(source!==updated){fs.writeFileSync(filename,updated);pagesChanged++;}
    }
    return {fuchsia:FUCHSIA,sourcesChanged,pagesChanged,homeBundles:[...bundles].filter(([before,after])=>before!==after).map(([before,after])=>({before,after}))};
}
if(require.main===module)console.log(JSON.stringify(build(process.argv[2]&&path.resolve(process.argv[2]))));
module.exports={build};
