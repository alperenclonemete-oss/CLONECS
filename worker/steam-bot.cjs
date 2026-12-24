// Chat side of the Steam bot. It talks to steam_bot.py over JSON lines and never sees the database.
// in : {allow:[steamId]} {send:id,to,text}      out: {ready} {friends:[steamId]} {friend,on} {sent:id} {failed:id} {said,text} {down}
const FRIEND=3,ASKED=2; // EFriendRelationship: Friend, RequestRecipient

function createBot(client,emit,{pace=4000}={}){
  let allowed=null,ready=false,busy=false;
  const queue=[];
  const known=()=>Object.entries(client.myFriends||{});
  function sync(){
    if(!ready||!allowed)return;
    for(const [id,state] of known()){
      if(state===ASKED&&allowed.has(id))client.addFriend(id);        // Accept only people who asked on the site.
      else if(state===FRIEND&&!allowed.has(id))client.removeFriend(id); // They turned it off, so free the place.
    }
  }
  async function pump(){
    if(busy||!ready)return;
    busy=true;
    while(queue.length&&ready){
      const job=queue.shift();
      if(!allowed?.has(job.to)||client.myFriends?.[job.to]!==FRIEND)emit({failed:job.send});
      else try{await client.chat.sendFriendMessage(job.to,job.text,{containsBbCode:false});emit({sent:job.send})}
      catch{emit({failed:job.send})}
      await new Promise(done=>setTimeout(done,pace));
    }
    busy=false;
  }
  client.on('loggedOn',()=>client.setPersona(1));
  client.on('friendsList',()=>{
    ready=true;emit({ready:true});
    emit({friends:known().filter(([,state])=>state===FRIEND).map(([id])=>id)});
    sync();pump();
  });
  client.on('friendRelationship',(who,state)=>{
    const id=String(who.getSteamID64?who.getSteamID64():who);
    if(state===FRIEND)emit({friend:id,on:true});
    else if(state!==ASKED)emit({friend:id,on:false});
    sync();
  });
  client.chat.on('friendMessage',m=>{
    const id=String(m.steamid_friend.getSteamID64?m.steamid_friend.getSteamID64():m.steamid_friend);
    if(allowed?.has(id))emit({said:id,text:String(m.message_no_bbcode??m.message??'').slice(0,40)});
  });
  client.on('disconnected',()=>{ready=false});
  return{
    handle(line){
      let job;try{job=JSON.parse(line)}catch{return}
      if(Array.isArray(job.allow)){allowed=new Set(job.allow.map(String));sync()}
      else if(job.send!==undefined&&job.to&&job.text){queue.push(job);pump()}
      else if(job.farewell&&job.text&&client.myFriends?.[job.farewell]===FRIEND){
        allowed?.delete(job.farewell); // Nothing that is still waiting may follow the goodbye.
        client.chat.sendFriendMessage(job.farewell,job.text,{containsBbCode:false}).catch(()=>{});
      }
    }
  };
}
module.exports={createBot};

if(require.main===module){
  const token=process.env.STEAM_BOT_REFRESH_TOKEN;
  if(!token){process.stderr.write('STEAM_BOT_REFRESH_TOKEN is missing\n');process.exit(2)}
  const SteamUser=require('steam-user');
  const client=new SteamUser({autoRelogin:true});
  const emit=data=>process.stdout.write(JSON.stringify(data)+'\n');
  const bot=createBot(client,emit);
  client.on('error',e=>{emit({down:String(e.eresult||'error')});setTimeout(()=>process.exit(1),200)});
  require('readline').createInterface({input:process.stdin}).on('line',bot.handle).on('close',()=>{client.logOff();setTimeout(()=>process.exit(0),300)});
  client.logOn({refreshToken:token});
}
