// File-type validation, not a malware verdict. All supported formats retain their real extension.
const { inflateRawSync } = require('node:zlib');
const { safeOfficeXml } = require('./recruitment-office-xml');
const TYPES = { 'application/pdf':'pdf','application/msword':'doc',
 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx',
 'application/rtf':'rtf','text/rtf':'rtf','image/png':'png','image/jpeg':'jpg','image/jpg':'jpg','image/webp':'webp' };
const crcTable=Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);return n>>>0;});
function crc32(bytes){let crc=0xffffffff;for(const byte of bytes)crc=(crc>>>8)^crcTable[(crc^byte)&255];return (crc^0xffffffff)>>>0;}
function docx(bytes) {
    // Read the central directory; bound both compressed and expanded content.
    let end=-1;
    for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(bytes.readUInt32LE(i)===0x06054b50){end=i;break;}
    if(end<0||end+22!==bytes.length||bytes.readUInt16LE(end+20)||bytes.readUInt16LE(end+4)||bytes.readUInt16LE(end+6))return false;
    const count=bytes.readUInt16LE(end+10),size=bytes.readUInt32LE(end+12),offset=bytes.readUInt32LE(end+16);
    if(!count||count>512||bytes.readUInt16LE(end+8)!==count||offset+size!==end)return false;
    // A second plausible EOCD makes reader selection ambiguous, even if it is
    // hidden in an extra field or a file payload. Ordinary Word ZIPs have one.
    for(let i=0;i+22<=end;i++)if(bytes.readUInt32LE(i)===0x06054b50&&i+22+bytes.readUInt16LE(i+20)===bytes.length)return false;
    let at=offset,total=0;const names=new Set(),ranges=[];let document=false,types=false;
    for(let i=0;i<count;i++){
        if(at+46>offset+size||bytes.readUInt32LE(at)!==0x02014b50)return false;
        const flags=bytes.readUInt16LE(at+8),method=bytes.readUInt16LE(at+10),crc=bytes.readUInt32LE(at+16),packed=bytes.readUInt32LE(at+20),unpacked=bytes.readUInt32LE(at+24);
        const length=bytes.readUInt16LE(at+28),extra=bytes.readUInt16LE(at+30),comment=bytes.readUInt16LE(at+32),local=bytes.readUInt32LE(at+42);
        if(at+46+length+extra+comment>offset+size||flags&1||![0,8].includes(method))return false;
        const name=bytes.subarray(at+46,at+46+length).toString('utf8');
        if(names.has(name.toLowerCase())||name.includes('\0')||name.includes('..')||name.includes('\\')||name.startsWith('/')||/vbaProject|activeX|embeddings\//i.test(name))return false;
        names.add(name.toLowerCase());total+=unpacked;
        if(total>12000000||local+30>offset||bytes.readUInt32LE(local)!==0x04034b50)return false;
        const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);
        if(start+packed>offset)return false;
        if(bytes.readUInt16LE(local+6)!==flags||bytes.readUInt16LE(local+8)!==method||bytes.readUInt16LE(local+26)!==length||!bytes.subarray(local+30,local+30+length).equals(bytes.subarray(at+46,at+46+length)))return false;
        let stop=start+packed;
        if(flags&8){
            if(stop+12>offset)return false;
            if(bytes.readUInt32LE(stop)===0x08074b50)stop+=4;
            if(stop+12>offset||bytes.readUInt32LE(stop)!==crc||bytes.readUInt32LE(stop+4)!==packed||bytes.readUInt32LE(stop+8)!==unpacked)return false;
            stop+=12;
        }else if(bytes.readUInt32LE(local+14)!==crc||bytes.readUInt32LE(local+18)!==packed||bytes.readUInt32LE(local+22)!==unpacked)return false;
        ranges.push([local,stop]);
        const input=bytes.subarray(start,start+packed);
        const content=method===8?inflateRawSync(input,{maxOutputLength:4000000}):input;
        if(content.length!==unpacked||crc32(content)!==crc)return false;
        if(/\.(?:xml|rels)$/i.test(name)){
            const text=content.toString('utf8');
            if(/<!DOCTYPE|<!ENTITY/i.test(text)||!safeOfficeXml(text))return false;
            if(name==='word/document.xml')document=/<(?:\w+:)?document\b/.test(text);
            else if(name==='[Content_Types].xml') types=/<(?:\w+:)?Types\b/.test(text)&&/wordprocessingml\.document\.main\+xml/.test(text)&&!/macroEnabled/i.test(text);
        }
        at+=46+length+extra+comment;
    }
    ranges.sort((a,b)=>a[0]-b[0]);let covered=0;
    for(const [from,to] of ranges){if(from!==covered)return false;covered=to;}
    return covered===offset&&at===offset+size&&document&&types;
}
function legacyDoc(bytes) {
    if(bytes.length<1536 || !bytes.subarray(0,8).equals(Buffer.from('d0cf11e0a1b11ae1','hex')) ||
       bytes.readUInt16LE(28)!==0xfffe) return false;
    const major=bytes.readUInt16LE(26),shift=bytes.readUInt16LE(30);
    if(!((major===3&&shift===9)||(major===4&&shift===12)) || bytes.readUInt16LE(32)!==6) return false;
    const size=2**shift, count=bytes.length/size-1;
    if(!Number.isInteger(count)||count<2||bytes.readUInt32LE(72)!==0) return false;
    const fatCount=bytes.readUInt32LE(44);
    if(!fatCount||fatCount>109||fatCount>count)return false;
    const fats=[],seenFat=new Set();
    for(let i=0;i<fatCount;i++){
        const id=bytes.readUInt32LE(76+i*4);
        if(id>=count||seenFat.has(id))return false;
        seenFat.add(id);fats.push(bytes.subarray((id+1)*size,(id+2)*size));
    }
    const next=id=>{const n=Math.floor(id/(size/4)),off=id%(size/4)*4;return fats[n]?.readUInt32LE(off);};
    let sector=bytes.readUInt32LE(48),word=false,root=false;const seen=new Set();
    while(sector!==0xfffffffe){
        if(sector>=count||seen.has(sector)||seenFat.has(sector))return false;
        seen.add(sector);
        const dir=bytes.subarray((sector+1)*size,(sector+2)*size);
        for(let at=0;at<size;at+=128){
            const type=dir[at+66];if(type===0)continue;
            const length=dir.readUInt16LE(at+64);
            if(![1,2,5].includes(type)||length<2||length>64||length%2||dir.readUInt16LE(at+length-2)!==0)return false;
            const name=dir.toString('utf16le',at,at+length-2);
            if(name.includes('\0'))return false;
            // Inspect every allocated directory entry, including disconnected entries.
            if(/vba|macro|^_?project(?:wm)?$|^objectpool$|^mbd|^package$|activex|^\x01ole(?:10native)?$/i.test(name))return false;
            if(type===5){if(root||name!=='Root Entry')return false;root=true;}
            if(type===2&&name==='WordDocument')word=true;
        }
        sector=next(sector);if(sector===undefined)return false;
    }
    return root&&word;
}

function matches(type,bytes){
 const starts=hex=>bytes.subarray(0,hex.length/2).equals(Buffer.from(hex,'hex'));
 if(type==='pdf')return /^%PDF-\d\.\d/.test(bytes.subarray(0,8).toString('ascii'))&&/%%EOF\s*$/.test(bytes.subarray(-1024).toString('ascii'));
 if(type==='rtf')return /^\{\\rtf[1-9]/.test(bytes.subarray(0,8).toString('ascii'))&&/\}\s*$/.test(bytes.subarray(-32).toString('ascii'))&&!/\\(?:object|objdata|objemb)\b/i.test(bytes.toString('latin1'));
 if(type==='doc')return legacyDoc(bytes);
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
