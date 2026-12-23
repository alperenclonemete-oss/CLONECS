// Read a CS2 crosshair code of the format that arrived in September 2026 (CS + 44 characters, 32 bytes).
// Layout after github.com/akiver/csgo-sharecode (MIT).
const letters='ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789';
function decode(code){
 if(!/^CS[A-HJ-Za-fh-km-z2-9]{44}$/.test(code))throw Error('Not a current crosshair code: '+code);
 let n=0n;for(const c of [...code.slice(2)].reverse())n=n*57n+BigInt(letters.indexOf(c));
 const b=Buffer.from(n.toString(16).padStart(64,'0'),'hex');
 if(b.length!==32||b[1]!==1||b[0]!==(b.subarray(1).reduce((a,x)=>a+x,0)&255))throw Error('Damaged crosshair code: '+code);
 return {format:'cs2-v1',style:b[4]&31,followRecoil:!!(b[4]&32),centerDotEnabled:!!(b[4]&64),tStyleEnabled:!!(b[4]&128),
  outlineMode:b[13]>>6,red:b[5],green:b[6],blue:b[7],alpha:b[8],outlineRed:b[9],outlineGreen:b[10],outlineBlue:b[11],outlineAlpha:b[12],
  gap:b.readInt16LE(14),length:b[16],thickness:b[13]&63,dynamicSpreadLimit:b[17],screenHeight:b.readUInt16LE(2)};
}
module.exports={decode};
