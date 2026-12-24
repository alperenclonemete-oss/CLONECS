const assert=require('assert'),{EventEmitter}=require('events'),{createBot}=require('../worker/steam-bot.cjs');
const A='76561199158267709',B='76561198265366770',C='76561198000000002';
(async()=>{
  const client=new EventEmitter(),out=[],added=[],removed=[],messages=[];
  Object.assign(client,{myFriends:{[A]:2,[B]:2,[C]:3},setPersona(){},addFriend:id=>added.push(id),removeFriend:id=>removed.push(id),
    chat:Object.assign(new EventEmitter(),{sendFriendMessage:async(to,text)=>{if(text==='bad')throw Error('x');messages.push([to,text])}})});
  const bot=createBot(client,e=>out.push(e),{pace:0}),wait=async done=>{for(let i=0;i<200&&!done();i++)await new Promise(r=>setTimeout(r,10))};
  client.emit('friendsList');
  assert.deepEqual(out,[{ready:true},{friends:[C]}],'reports the whole friend list, so people who left while it was offline are noticed');
  assert.deepEqual([added,removed],[[],[]],'nothing happens before the list of allowed people arrives');
  bot.handle(JSON.stringify({allow:[A]}));
  assert.deepEqual(added,[A],'accepts only the person who asked on the site');
  assert.deepEqual(removed,[C],'lets go of someone who turned it off');
  client.myFriends[A]=3;client.emit('friendRelationship',A,3);
  assert.deepEqual(out.at(-1),{friend:A,on:true});
  bot.handle(JSON.stringify({send:1,to:A,text:'hi'}));bot.handle(JSON.stringify({send:2,to:B,text:'no'}));bot.handle(JSON.stringify({send:3,to:A,text:'bad'}));
  await wait(()=>out.some(e=>e.failed===3));
  assert.deepEqual(messages,[[A,'hi']]);
  assert.deepEqual(out.slice(-3),[{sent:1},{failed:2},{failed:3}]);
  client.chat.emit('friendMessage',{steamid_friend:A,message:'dur'});client.chat.emit('friendMessage',{steamid_friend:B,message:'dur'});
  assert.deepEqual(out.at(-1),{said:A,text:'dur'});
  bot.handle(JSON.stringify({send:4,to:A,text:'first'}));bot.handle(JSON.stringify({send:5,to:A,text:'late'}));bot.handle(JSON.stringify({farewell:A,text:'bye'}));
  await wait(()=>out.some(e=>e.failed===5||e.sent===5));
  assert(messages.some(m=>m[1]==='bye')&&!messages.some(m=>m[1]==='late'),'nothing follows the goodbye');
  bot.handle('not json');
  console.log('steam bot chat rules ok');
})().catch(e=>{console.error(e);process.exit(1)});
