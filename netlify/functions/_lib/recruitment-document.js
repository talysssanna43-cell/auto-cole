// File-type validation, not a malware verdict. All supported formats retain their real extension.
const { inflateRawSync } = require('node:zlib');
const TYPES = { 'application/pdf':'pdf','application/msword':'doc',
 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx',
 'application/rtf':'rtf','text/rtf':'rtf','image/png':'png','image/jpeg':'jpg','image/jpg':'jpg','image/webp':'webp' };
function docx(bytes) {
    // Read the central directory; bound both compressed and expanded content.
    let end=-1;
    for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(bytes.readUInt32LE(i)===0x06054b50){end=i;break;}
    if(end<0||bytes.readUInt16LE(end+4)||bytes.readUInt16LE(end+6))return false;
    const count=bytes.readUInt16LE(end+10),size=bytes.readUInt32LE(end+12),offset=bytes.readUInt32LE(end+16);
    if(!count||count>512||offset+size>end)return false;
    let at=offset,total=0;const names=new Set();let document=false,types=false;
    for(let i=0;i<count;i++){
        if(at+46>offset+size||bytes.readUInt32LE(at)!==0x02014b50)return false;
        const flags=bytes.readUInt16LE(at+8),method=bytes.readUInt16LE(at+10),packed=bytes.readUInt32LE(at+20),unpacked=bytes.readUInt32LE(at+24);
        const length=bytes.readUInt16LE(at+28),extra=bytes.readUInt16LE(at+30),comment=bytes.readUInt16LE(at+32),local=bytes.readUInt32LE(at+42);
        if(at+46+length+extra+comment>offset+size||flags&1||![0,8].includes(method))return false;
        const name=bytes.subarray(at+46,at+46+length).toString('utf8');
        if(names.has(name)||name.includes('..')||name.includes('\\')||name.startsWith('/')||/vbaProject|activeX|embeddings\//i.test(name))return false;
        names.add(name);total+=unpacked;
        if(total>12000000||local+30>offset||bytes.readUInt32LE(local)!==0x04034b50)return false;
        const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);
        if(start+packed>offset)return false;
        if(name==='word/document.xml'||name==='[Content_Types].xml'){
            const input=bytes.subarray(start,start+packed);
            const xml=(method===8?inflateRawSync(input,{maxOutputLength:4000000}):input);
            if(xml.length!==unpacked)return false;
            const text=xml.toString('utf8');
            if(/<!DOCTYPE|<!ENTITY/i.test(text))return false;
            if(name==='word/document.xml')document=/<(?:\w+:)?document\b/.test(text);
            else types=/<(?:\w+:)?Types\b/.test(text)&&/wordprocessingml\.document\.main\+xml/.test(text)&&!/macroEnabled/i.test(text);
        }
        at+=46+length+extra+comment;
    }
    return at===offset+size&&document&&types;
}
function matches(type,bytes){
 const starts=hex=>bytes.subarray(0,hex.length/2).equals(Buffer.from(hex,'hex'));
 if(type==='pdf')return /^%PDF-\d\.\d/.test(bytes.subarray(0,8).toString('ascii'))&&/%%EOF\s*$/.test(bytes.subarray(-1024).toString('ascii'));
 if(type==='rtf')return /^\{\\rtf[1-9]/.test(bytes.subarray(0,8).toString('ascii'))&&/\}\s*$/.test(bytes.subarray(-32).toString('ascii'))&&!/\\(?:object|objdata|objemb)\b/i.test(bytes.toString('latin1'));
 if(type==='doc')return bytes.length>=512&&starts('d0cf11e0a1b11ae1')&&bytes.includes(Buffer.from('WordDocument','utf16le'));
 if(type==='docx')return starts('504b0304')&&docx(bytes);
 if(type==='jpg')return bytes.length>=12&&starts('ffd8ff')&&bytes.subarray(-2).equals(Buffer.from('ffd9','hex'));
 if(type==='webp')return bytes.length>=20&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.readUInt32LE(4)+8===bytes.length&&bytes.toString('ascii',8,12)==='WEBP'&&['VP8 ','VP8L','VP8X'].includes(bytes.toString('ascii',12,16));
 if(type==='png'){
    if(!starts('89504e470d0a1a0a')||bytes.length<45||bytes.toString('ascii',12,16)!=='IHDR'||bytes.readUInt32BE(8)!==13)return false;
    let at=8,hasData=false;
    while(at+12<=bytes.length){const n=bytes.readUInt32BE(at),kind=bytes.toString('ascii',at+4,at+8);if(n>bytes.length-at-12)return false;
        if(kind==='IDAT')hasData=true;if(kind==='IEND')return hasData&&n===0&&at+12===bytes.length;at+=12+n;}
 }
 return false;
}
function validateRecruitmentDocument(value){
 const data=String(value||'');if(!data)return null;
 const match=/^data:([^;]+);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(data);
 if(!match||!TYPES[match[1].toLowerCase()]||data.length>2100000||match[2].length%4!==0)throw Error('INVALID_DOCUMENT');
 const bytes=Buffer.from(match[2],'base64'),extension=TYPES[match[1].toLowerCase()];
 try{if(!bytes.length||bytes.length>1500000||bytes.toString('base64')!==match[2]||!matches(extension,bytes))throw Error('INVALID_DOCUMENT');}
 catch{throw Error('INVALID_DOCUMENT');}
 return {data,mime:match[1].toLowerCase(),extension,content:match[2]};
}
module.exports={validateRecruitmentDocument};
