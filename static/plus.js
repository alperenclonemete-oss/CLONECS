(() => {
'use strict';
const body=document.body,{provider,token}=body.dataset,practice='practice' in body.dataset;
const all=selector=>[...document.querySelectorAll(selector)];
const lang=()=>document.documentElement.lang==='tr'?'tr':'en';
// The server answers in Turkish. These are the answers this page can get.
const english={
  'Önce giriş yap.':'Sign in first.',
  'Plus şu an satışta değil.':'Plus is not on sale right now.',
  'Devam etmek için abonelik koşullarını onayla.':'Tick the box to accept the subscription rules.',
  'Plus aboneliğin zaten açık.':'Your Plus subscription is already on.',
  'Fiyat değişti. Sayfayı yenileyip tekrar dene.':'The price has changed. Reload the page and try again.',
  'Sipariş bulunamadı.':'We could not find this order.',
  'Çok fazla deneme yapıldı. Biraz sonra tekrar dene.':'Too many attempts. Try again a little later.',
  'Ödeme sistemine şu an ulaşılamıyor. Biraz sonra tekrar dene.':'The payment service can’t be reached right now. Try again a little later.',
  'Bağlantı kurulamadı. İnternetini kontrol edip tekrar dene.':'No connection. Check your internet and try again.',
  'Ödeme penceresi açılamadı. Reklam engelleyicin varsa bu sayfada kapatıp tekrar dene.':'The payment window did not open. If you use an ad blocker, turn it off for this page and try again.',
  'Ödemen henüz görünmüyor. Kartından para çekildiyse Plus birkaç dakika içinde kendiliğinden açılır.':'We can’t see your payment yet. If your card was charged, Plus opens by itself within a few minutes.'
};
let price='',order='',paid=false;
function show(view){for(const part of all('[data-view]'))part.hidden=part.dataset.view!==view}
function fail(text=''){for(const p of all('.error')){p.hidden=!text;p.textContent=p.closest('article').lang==='tr'?text:english[text]||text}}
async function ask(path,data){
  let answer;
  try{answer=await fetch(path,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})}
  catch{throw Error('Bağlantı kurulamadı. İnternetini kontrol edip tekrar dene.')}
  const found=await answer.json().catch(()=>({}));
  if(!answer.ok)throw Object.assign(Error(found.detail||'Ödeme sistemine şu an ulaşılamıyor. Biraz sonra tekrar dene.'),{status:answer.status});
  return found;
}
const bought=data=>data.subscription&&!data.subscription.gift;
function finish({subscription}){
  const until=subscription.renews_at||subscription.ends_at;
  for(const p of all('[data-until]')){
    const tr=p.closest('article').lang==='tr',day=until?new Date(until*1000).toLocaleDateString(tr?'tr':'en',{day:'numeric',month:'long',year:'numeric'}):'';
    p.textContent=!until?'':subscription.renews_at?(tr?`${day} tarihinde yenilenir.`:`Renews on ${day}.`):(tr?`${day} tarihine kadar açık.`:`Open until ${day}.`);
  }
  fail();show('done');
}
async function load(){
  try{
    const data=await ask('/api/billing/offer');
    if(bought(data))return finish(data);
    price=data.price.text;
    for(const p of all('[data-price]'))p.textContent=price;
    show('buy');
  }catch(error){
    if(error.status===401)return show('guest');
    show('');fail(error.message);
  }
}
async function check(){
  paid=true;fail();show('wait');
  for(let i=0;i<20;i++){
    try{const data=await ask('/api/billing/confirm',{transaction_id:order});if(bought(data))return finish(data)}catch(error){if(error.status===404)break}
    await new Promise(done=>setTimeout(done,i<8?2000:5000));
  }
  show('');fail('Ödemen henüz görünmüyor. Kartından para çekildiyse Plus birkaç dakika içinde kendiliğinden açılır.');
}
const buttons=on=>{for(const b of all('[data-buy]'))b.disabled=!on};
if(provider==='paddle'&&window.Paddle){
  if(practice)Paddle.Environment.set('sandbox');
  // An address with ?_ptxn= comes from Paddle, for example to renew a card. Paddle opens it by itself.
  Paddle.Initialize({token,eventCallback(event){
    if(event.name==='checkout.completed'){order=event.data?.transaction_id||order;Paddle.Checkout.close();check()}
    else if(event.name==='checkout.closed'&&!paid)buttons(true);
    else if(event.name==='checkout.error'||event.type==='checkout.error'){buttons(true);fail('Ödeme sistemine şu an ulaşılamıyor. Biraz sonra tekrar dene.')}
  }});
}
async function buy(box){
  fail();
  if(!box.checked){box.focus();return fail('Devam etmek için abonelik koşullarını onayla.')}
  if(provider==='paddle'&&!window.Paddle)return fail('Ödeme penceresi açılamadı. Reklam engelleyicin varsa bu sayfada kapatıp tekrar dene.');
  buttons(false);
  try{
    order=(await ask('/api/billing/checkout',{accepted:true,price,lang:lang()})).transaction_id;
    if(provider==='paddle')return Paddle.Checkout.open({transactionId:order,settings:{displayMode:'overlay',theme:'dark',locale:lang()}});
    await ask('/api/billing/test/pay',{transaction_id:order});
    await check();
  }catch(error){buttons(true);fail(error.message)}
}
for(const b of all('[data-buy]'))b.addEventListener('click',()=>buy(b.closest('article').querySelector('input[type=checkbox]')));
for(const b of all('[data-sign-in]'))b.addEventListener('click',()=>{try{sessionStorage.setItem('vantap-next','/plus')}catch{}location.href='/#login'});
load();
})();
