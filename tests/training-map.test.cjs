// The daily drills send players into our own Workshop map, so every way there has to lead somewhere.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/training.js','utf8').replace(/\r\n/g,'\n');
const {warmups,drills,halls,places}=vm.runInNewContext(source.slice(source.indexOf('const warmups='),source.indexOf('const lengths='))+';({warmups,drills,halls,places})');
const pool=vm.runInNewContext(fs.readFileSync('static/aim-map.js','utf8').match(/pool:(\[[^\]]+\])/)[1]);
const context={window:{}};vm.runInNewContext(fs.readFileSync('static/i18n-extra.js','utf8'),context);
const all=[...warmups,...Object.values(drills).flat()];
test('every drill has a place, a picture and a text in every language',()=>{
 for(const [id,title,text,question,outOf,where] of all){
  assert(halls[where]||places[where],id);
  if(halls[where])assert(fs.existsSync('static/vantap-map/'+halls[where][2]+'.webp'),id);
  for(const words of [title,text,question].filter(Boolean))assert.equal(context.window.CloneLocaleText[words]?.length,9,words);
  assert(Number.isInteger(outOf)&&outOf>=0,id);
 }
 assert.equal(new Set(all.map(d=>d[0])).size,all.length);
});
test('maps outside our own still have a drill for every topic',()=>{
 for(const [topic,list] of Object.entries(drills))assert(list.some(d=>!halls[d[5]]?.[3]),topic);
 for(const map of pool)assert(fs.existsSync('static/map-scenes/de_'+map+'.webp'),map);
});
