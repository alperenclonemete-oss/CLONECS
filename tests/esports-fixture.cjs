// Made-up matches in the shape /api/esports answers with. Names say TEST, so a screenshot is never taken for a real result.
const DAY=864e5,at=days=>new Date(Date.now()+days*DAY).toISOString().slice(0,19)+'Z';
const club=(id,name)=>({id,name:'TEST '+name,logo:null});
const [a,b,c,d]=[club(1,'Alpha'),club(2,'Bravo'),club(3,'Charlie'),club(4,'Delta')];
const event={id:90,name:'TEST Major'};
const match=(id,teams,score,more={})=>({id,status:'finished',at:at(-3),bo:3,round:'Semifinal 1',teams,score,winner:score?(score[0]>score[1]?teams[0]:teams[1]).id:null,forfeit:false,stream:null,maps:[],stage:'Playoffs',stage_id:21,tier:'s',event,...more});
const semi1=match(11,[a,b],[2,1],{maps:[{winner:1,minutes:40},{winner:2,minutes:35},{winner:1,minutes:52}]}),semi2=match(12,[c,d],[0,2],{round:'Semifinal 2'});
const final=match(13,[a,d],[3,1],{round:'Grand final',bo:5,at:at(-2),from:[{id:11,lost:false},{id:12,lost:false}]});
const third=match(14,[b,c],[2,0],{round:'3rd place decider match',at:at(-2),from:[{id:11,lost:true},{id:12,lost:true}]});
const next=match(17,[{...a,name:'A, B;\r\nATTENDEE:bad'},{...b,name:'<img src=x onerror=window.hacked=1>'}],null,{status:'not_started',at:'2030-04-05T19:00:00Z',round:'Round 3',stream:'https://www.twitch.tv/test'});
const answers={
 'matches/running':[match(15,[a,c],[1,0],{status:'running',at:at(-.05),winner:null,maps:[{winner:1,minutes:33}],stream:'https://www.twitch.tv/test'})],
 'matches/upcoming':[match(16,[b,null],null,{status:'not_started',at:at(.0005),round:'Upper bracket quarterfinal 2'}),next,...Array.from({length:12},(_,i)=>match(30+i,[c,d],null,{status:'not_started',at:at(3+i),round:'Opening match'}))],
 'matches/past':[final,third,semi1,semi2,match(18,[a,b],[0,0],{status:'canceled',winner:null,round:'Elimination match'})],
 events:[
  {id:90,name:'TEST Major',tier:'s',from:at(-20),to:at(-2),prize:{amount:1250000,currency:'USD'},winner:a,stages:[
   {id:20,name:'Stage 1',from:at(-20),to:at(-10),bracket:false,matches:2,teams:4},{id:21,name:'Playoffs',from:at(-4),to:at(-2),bracket:true,matches:4,teams:4}]},
  {id:91,name:'TEST Cup',tier:'d',from:at(-1),to:at(3),prize:null,winner:null,stages:[{id:22,name:'Group A',from:at(-1),to:at(3),bracket:false,matches:0,teams:0}]},
  {id:92,name:'TEST League',tier:'b',from:at(-30),to:at(-25),prize:{amount:1000,currency:'EUR'},winner:d,stages:[{id:23,name:'Group A',from:at(-30),to:at(-25),bracket:false,matches:0,teams:0}]}],
 'tournament/21/brackets':[semi1,semi2,final,third],
 'tournament/20/matches':[match(19,[a,b],[2,0],{at:at(-19),round:'Round 1'}),match(24,[c,d],[1,2],{at:at(-18),round:'Round 2'})],
 'tournament/20/standings':[a,b,c,d].map((team,i)=>({team,wins:3-i,losses:i})),
 'tournament/21/rosters':[{...a,players:[{name:'TestPlayer A',country:'TR'}]},{...b,players:[]}]
};
/** The answer for a path below /api/esports/, or null when nothing is known. */
module.exports=path=>{
 const one=path.match(/^match\/(\d+)$/),every=Object.entries(answers).filter(([k])=>k.startsWith('matches/')||k.endsWith('brackets')||k.endsWith('/matches')).flatMap(([,v])=>v);
 const data=one?every.find(m=>m.id===+one[1]):answers[path];
 return {status:'ok',source:'PandaScore',updated_at:Math.floor(Date.now()/1000),data:data??(one?null:[])};
};
