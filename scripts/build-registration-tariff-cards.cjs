const fs=require('node:fs'),path=require('node:path');
const {parseHTML}=require('linkedom');

function build(root=path.resolve(__dirname,'..')){
    const {document}=parseHTML(fs.readFileSync(path.join(root,'tarifs.html'),'utf8'));
    const cards={};
    for(const [section,gearbox,families]of [
        ['manual-pricing','manual',['chill','premium','accelere']],
        ['auto-pricing','auto',['chill','premium','accelere']],
        ['aac-manual','manual',['aac','supervisee']],
        ['aac-auto','auto',['aac','supervisee']]
    ]){
        const source=[...document.querySelectorAll(`#${section} .pricing-card`)];
        if(source.length!==families.length)throw Error('Tariff card count changed: '+section);
        source.forEach((card,index)=>{
            const list=card.querySelector('.features-list').cloneNode(true);
            for(const node of [list,...list.querySelectorAll('*')]){
                node.removeAttribute('id');
                for(const attribute of [...node.attributes])if(/^on/i.test(attribute.name))node.removeAttribute(attribute.name);
            }
            for(const count of list.querySelectorAll('.cours-count'))count.textContent='{{courses}}';
            if(!list.innerHTML.includes('{{courses}}'))list.innerHTML=list.innerHTML.replace(/\b(?:13|20)(?=\s+cours de conduite)/,'<span class="cours-count">{{courses}}</span>');
            if(!list.innerHTML.includes('{{courses}}'))throw Error('Missing course count: '+section);
            const title=card.querySelector('.card-header h3').cloneNode(true);
            title.querySelectorAll('br').forEach(node=>node.replaceWith(' '));
            const vehicle=card.querySelector('.pricing-vehicle').cloneNode(true);
            vehicle.querySelector('img').setAttribute('sizes','(max-width:760px) 86px, 104px');
            cards[families[index]+'-'+gearbox]={title:title.textContent.replace(/\s+/g,' ').trim(),highlight:card.querySelector('.card-highlight, .premium-exam-preview')?.textContent.trim()||'',vehicle:vehicle.outerHTML,features:list.innerHTML};
        });
    }
    const source='// Generated from the public Tarifs cards. Run build-registration-tariff-cards.cjs.\nwindow.BreteuilRegistrationTariffContent=Object.freeze('+JSON.stringify(cards).replace(/</g,'\\u003c')+');\n';
    const target=path.join(root,'assets/js/registration-tariff-content.js');
    const changed=!fs.existsSync(target)||fs.readFileSync(target,'utf8')!==source;
    if(changed)fs.writeFileSync(target,source);
    return {cards:Object.keys(cards).length,changed};
}
if(require.main===module)console.log(JSON.stringify(build(process.argv[2]&&path.resolve(process.argv[2]))));
module.exports={build};
