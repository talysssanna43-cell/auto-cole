const LIMITS={prenom:80,nom:100,email:320,telephone:40,date_nais:10,adresse:260,code_postal:15,ville:100,numero_neph:12};
function normalizeProfileChanges(input,expected){
 if(!input||Array.isArray(input)||typeof input!=='object'||!expected||Array.isArray(expected)||typeof expected!=='object')throw Error('INVALID_PROFILE_CHANGES');
 const changes={},original={};
 for(const key of Object.keys(expected))if(!Object.hasOwn(LIMITS,key))throw Error('INVALID_PROFILE_CHANGES');
 for(const[key,value]of Object.entries(input)){
  if(!Object.hasOwn(LIMITS,key)||!Object.hasOwn(expected,key)||(value!==null&&typeof value!=='string'))throw Error('INVALID_PROFILE_CHANGES');
  let text=value===null?'':value.trim();
  if(key==='email'){text=text.toLowerCase();if(!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(text))throw Error('INVALID_EMAIL');}
  if(key==='numero_neph'){text=text.replace(/\s/g,'');if(text&&!/^\d{12}$/.test(text))throw Error('INVALID_NEPH');}
  if(text.length>LIMITS[key]||/[<>\u0000-\u001f\u007f]/.test(text))throw Error('INVALID_PROFILE_CHANGES');
  if(key==='date_nais'&&text){const date=new Date(text+'T12:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(text)||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==text||text>new Date().toISOString().slice(0,10))throw Error('INVALID_BIRTH_DATE');}
  if(key==='telephone'&&text&&!/^[+\d\s().-]{6,40}$/.test(text))throw Error('INVALID_PHONE');
  changes[key]=key==='date_nais'&&!text?null:text;
  original[key]=expected[key];
 }
 if(Object.keys(changes).length===0)throw Error('EMPTY_PROFILE_CHANGES');
 return {changes,expected:original};
}
module.exports={normalizeProfileChanges,LIMITS};
