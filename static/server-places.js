// Where servers and players are, and which servers are worth showing. Used by every server list on the site.
window.ServerPlaces=(()=>{
// City, country, latitude, longitude, Turkish name when it differs.
const places={};
for(const line of `Istanbul,TR,41.01,28.98,İstanbul|Ankara,TR,39.93,32.86|Izmir,TR,38.42,27.14,İzmir|Antalya,TR,36.9,30.7|Moscow,RU,55.75,37.62,Moskova|Saint-Petersburg,RU,59.94,30.31,St. Petersburg|Yekaterinburg,RU,56.84,60.61|Novosibirsk,RU,55.03,82.92|Yakutsk,RU,62.03,129.73|Vilnius,LT,54.69,25.28|Siauliai,LT,55.93,23.32|Warsaw,PL,52.23,21.01,Varşova|Frankfurt,DE,50.11,8.68|Limburg,DE,50.39,8.06|Falkenstein,DE,50.48,12.37|Nuremberg,DE,49.45,11.08,Nürnberg|Berlin,DE,52.52,13.4|Stockholm,SE,59.33,18.07|Copenhagen,DK,55.68,12.57,Kopenhag|Oslo,NO,59.91,10.75|Helsinki,FI,60.17,24.94|Amsterdam,NL,52.37,4.9|London,GB,51.51,-0.13,Londra|Dublin,IE,53.35,-6.26|Paris,FR,48.86,2.35|Gravelines,FR,50.99,2.13|Strasbourg,FR,48.57,7.75|Luxembourg,LU,49.61,6.13,Lüksemburg|Bettembourg,LU,49.52,6.1|Brussels,BE,50.85,4.35,Brüksel|Zurich,CH,47.37,8.54,Zürih|Vienna,AT,48.21,16.37,Viyana|Prague,CZ,50.08,14.44,Prag|Budapest,HU,47.5,19.04,Budapeşte|Bucharest,RO,44.43,26.1,Bükreş|Sofia,BG,42.7,23.32,Sofya|Belgrade,RS,44.79,20.45,Belgrad|Athens,GR,37.98,23.73,Atina|Milan,IT,45.46,9.19,Milano|Rome,IT,41.9,12.5,Roma|Madrid,ES,40.42,-3.7|Lisbon,PT,38.72,-9.14,Lizbon|Kyiv,UA,50.45,30.52,Kiev|Minsk,BY,53.9,27.57|Riga,LV,56.95,24.11|Tallinn,EE,59.44,24.75|Tbilisi,GE,41.72,44.79,Tiflis|Baku,AZ,40.41,49.87,Bakü|Yerevan,AM,40.18,44.51,Erivan|Almaty,KZ,43.24,76.89,Almatı|Astana,KZ,51.17,71.43|Tashkent,UZ,41.3,69.24,Taşkent|Ulaanbaatar,MN,47.89,106.91,Ulanbatur|Dubai,AE,25.2,55.27|Riyadh,SA,24.71,46.68,Riyad|Jerusalem,IL,31.77,35.21,Kudüs|Cairo,EG,30.04,31.24,Kahire|Casablanca,MA,33.57,-7.59,Kazablanka|Johannesburg,ZA,-26.2,28.05|Karachi,PK,24.86,67.01,Karaçi|Mumbai,IN,19.08,72.88|Delhi,IN,28.61,77.21|Dhaka,BD,23.81,90.41,Dakka|Bangkok,TH,13.76,100.5|Jakarta,ID,-6.21,106.85,Cakarta|Manila,PH,14.6,120.98|Singapore,SG,1.35,103.82,Singapur|Hong Kong,HK,22.32,114.17|Shanghai,CN,31.23,121.47,Şanghay|Taipei,TW,25.03,121.57|Seoul,KR,37.57,126.98,Seul|Tokyo,JP,35.68,139.69|Sydney,AU,-33.87,151.21,Sidney|Melbourne,AU,-37.81,144.96|Perth,AU,-31.95,115.86|Auckland,NZ,-36.85,174.76|New York,US,40.71,-74.01|Chicago,US,41.88,-87.63|Dallas,US,32.78,-96.8|Denver,US,39.74,-104.99|Atlanta,US,33.75,-84.39|Miami,US,25.76,-80.19|Los Angeles,US,34.05,-118.24|Seattle,US,47.61,-122.33|Phoenix,US,33.45,-112.07|Toronto,CA,43.65,-79.38|Vancouver,CA,49.28,-123.12|Mexico City,MX,19.43,-99.13,Meksiko|Bogota,CO,4.71,-74.07|Lima,PE,-12.05,-77.04|Santiago,CL,-33.45,-70.67|Buenos Aires,AR,-34.6,-58.38|Sao Paulo,BR,-23.55,-46.63`.split('|')){
 const [city,cc,lat,lon,tr]=line.split(',');places[city]={city,cc,at:[+lat,+lon],tr};
}
// Some providers name only the country; its main data centre city stands in for the distance.
const hubs={DE:'Frankfurt',BR:'Sao Paulo',AR:'Buenos Aires',AE:'Dubai',IN:'Mumbai'};
const zones={'Asia/Kolkata':'Delhi','Asia/Calcutta':'Delhi','Europe/Kiev':'Kyiv','Asia/Urumqi':'Shanghai','America/Detroit':'Chicago','America/Montreal':'Toronto','Africa/Lagos':'Johannesburg','Asia/Ulan_Bator':'Ulaanbaatar','Asia/Katmandu':'Delhi','Asia/Yakutsk':'Yakutsk','Asia/Omsk':'Novosibirsk','Europe/Samara':'Yekaterinburg','Turkey':'Istanbul'};
const modes={dm:'Deathmatch',hs:'Headshot DM',pistol:'Pistol DM',awp:'AWP DM',retake:'Retake',duel:'1v1','5x5':'5v5'};
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}};
const write=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch{}};

const key=s=>s.city||s.country||'';
const where=k=>places[k]||places[hubs[k]];
function here(){
 const saved=read('vantap-place','');if(places[saved])return saved;
 const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'',city=zone.split('/').pop().replace(/_/g,' ');
 return places[city]?city:zones[zone]||'';
}
const setHere=city=>write('vantap-place',places[city]?city:'');
// Browsers cannot reach game servers, so this is distance turned into milliseconds,
// until the player types in what CS2 really shows for that place.
function ping(k){
 const real=read('vantap-pings',{})[k];
 if(Number.isInteger(real))return {ms:real,real:true};
 const from=places[here()],to=where(k);if(!from||!to)return null;
 const rad=Math.PI/180,[a,b]=from.at,[c,d]=to.at;
 const h=Math.sin((c-a)*rad/2)**2+Math.cos(a*rad)*Math.cos(c*rad)*Math.sin((d-b)*rad/2)**2,km=12742*Math.asin(Math.sqrt(h));
 return {ms:Math.max(5,Math.round((6+Math.min(km,3000)*.018+Math.max(0,km-3000)*.013)/5)*5),real:false};
}
function setPing(k,ms){
 const all=read('vantap-pings',{});
 if(Number.isInteger(ms)&&ms>0&&ms<1000)all[k]=ms;else delete all[k];
 write('vantap-pings',all);
}
const lang=()=>document.documentElement.lang||'tr';
function country(cc){try{return new Intl.DisplayNames([lang()],{type:'region'}).of(cc)}catch{return cc||''}}
const city=k=>places[k]?(lang()==='tr'&&places[k].tr)||k:/^[A-Z]{2}$/.test(k)?country(k):k;

const free=s=>s.capacity>0?s.capacity-s.players:null;
const joinable=s=>Number.isInteger(s.players)&&(free(s)===null||free(s)>0);
// Lively but not about to fill up, then nearly full, then empty.
const appeal=s=>s.players>0?(free(s)===null||free(s)>1?2:1):0;
// The best few servers of every place, nearest place first; empty ones go last.
function best(rows,{mode,map,place,each=3}={}){
 const groups=new Map();
 for(const s of rows){
   if(!joinable(s)||mode&&s.group!==mode||map&&s.map!==map||place&&key(s)!==place)continue;
   const k=key(s);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(s);
 }
 const out=[];
 for(const [k,list] of groups){
   const ms=ping(k)?.ms??Infinity;
   list.sort((a,b)=>appeal(b)-appeal(a)||b.players-a.players);
   for(const s of place?list:list.slice(0,each))out.push({s,ms});
 }
 return out.sort((a,b)=>(b.s.players>0)-(a.s.players>0)||(a.ms===b.ms?0:a.ms-b.ms)||appeal(b.s)-appeal(a.s)||b.s.players-a.s.players).map(x=>x.s);
}
const valid=a=>typeof a==='string'&&/^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(a)&&a.split(':')[0].split('.').every(n=>+n<256)&&+a.split(':')[1]>0&&+a.split(':')[1]<65536;
return {places,modes,key,here,setHere,ping,setPing,city,country,free,best,valid};
})();
