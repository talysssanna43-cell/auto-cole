// Read-only verification of the directory that will be published.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.argv[2] || path.join(__dirname,'..'));
const profilePages=['admin-planning.html','espace-moniteur.html'];
const profileDependencies=['assets/css/evaluation-profile.css','assets/js/evaluation-provisional.js','assets/js/evaluation-rubric.js','assets/js/evaluation-paper-rubric.js','assets/js/evaluation-display.js','assets/js/evaluation-profile.js'];
const required=['admin-evaluation.html','bareme-evaluation-depart.html','evaluation-depart.html','assets/js/evaluation-depart.js','assets/js/evaluation-provisional.js','assets/js/admin-evaluation.js','assets/js/evaluation-rubric.js','assets/js/evaluation-paper-rubric.js','assets/js/evaluation-bareme.js',...profilePages,...profileDependencies];
for(const name of required){
    if(!fs.existsSync(path.join(root,name)))throw Error('Evaluation release file missing: '+name);
}
const page=fs.readFileSync(path.join(root,'admin-evaluation.html'),'utf8');
if(!page.includes('20261023-initial') || !page.includes('data-roles="admin"') || !page.includes('assets/js/evaluation-profile.js') || page.includes('id="evaluationForm"'))throw Error('Evaluation consultation page version or protection missing');
for(const pageName of ['admin-evaluation.html','bareme-evaluation-depart.html','evaluation-depart.html',...profilePages]){
    const html=fs.readFileSync(path.join(root,pageName),'utf8');
    if(profilePages.includes(pageName)){
        for(const dependency of profileDependencies){
            if(!html.includes(dependency))throw Error('Evaluation profile dependency not referenced in '+pageName+': '+dependency);
        }
    }
    for(const match of html.matchAll(/(?:src|href)="(assets\/[^"?#]+)/g)){
        if(!fs.existsSync(path.join(root,match[1])))throw Error('Evaluation dependency missing: '+match[1]);
    }
}
console.log('Evaluation pages, rubric and dependencies present in publication directory.');
