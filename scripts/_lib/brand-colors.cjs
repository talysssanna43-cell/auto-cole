const FUCHSIA='#f00078',NEUTRAL='#f5f5f7';
function replacement(r,g,b,alpha=1){
    r/=255;g/=255;b/=255;
    const hi=Math.max(r,g,b),lo=Math.min(r,g,b),d=hi-lo,l=(hi+lo)/2;if(!d)return null;
    const saturation=d/(1-Math.abs(2*l-1));let hue=hi===r?((g-b)/d)%6:hi===g?(b-r)/d+2:(r-g)/d+4;hue=(hue*60+360)%360;
    if(hue<300||hue>345||saturation<.15)return null;
    if(l>.82)return NEUTRAL;
    if(alpha<.35)return `rgba(28,28,36,${alpha})`;
    return alpha===1?FUCHSIA:`rgba(240,0,120,${alpha})`;
}
function normalizeColors(source){
    return source.replace(/#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{4}\b|#[0-9a-fA-F]{3}\b/g,(raw,offset)=>{
        if(/href\s*=\s*["']\s*$/.test(source.slice(Math.max(0,offset-25),offset)))return raw;
        let hex=raw.slice(1);if(hex.length<=4)hex=hex.split('').map(c=>c+c).join('');
        return replacement(...[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)),hex.length===8?parseInt(hex.slice(6),16)/255:1)||raw;
    }).replace(/rgba?\(\s*(\d+)(?:\s*,\s*|\s+)(\d+)(?:\s*,\s*|\s+)(\d+)(?:\s*[,/]\s*([\d.]+))?\s*\)/g,
        (raw,r,g,b,a)=>replacement(+r,+g,+b,a===undefined?1:+a)||raw);
}
module.exports={FUCHSIA,NEUTRAL,normalizeColors};
