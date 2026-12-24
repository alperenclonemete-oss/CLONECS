(() => {
'use strict';
const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const day=at=>new Date(at*1000).toLocaleString('tr',{day:'numeric',month:'long',year:'numeric'});
const money=row=>new Intl.NumberFormat('tr',{style:'currency',currency:row.currency}).format(row.amount/100);
async function ask(path,data){
  const answer=await fetch(path,data?{method:'POST',headers:{'Content-Type':'application/json','X-Lineup-Editor':'1'},body:JSON.stringify(data)}:{});
  const found=await answer.json().catch(()=>({}));
  if(!answer.ok)throw Error(found.detail||'İstek başarısız ('+answer.status+')');
  return found;
}
function paint({setup,numbers:n,sale,practice,mail,clash}){
  $('state').textContent=sale?'Plus satışta.':practice?'Plus deneme modunda, yalnızca sen görüyorsun.':'Plus satışta değil. Site ücretsiz çalışıyor.';
  if(clash.length)$('state').textContent+=' Paddle ayarında sorun var: '+clash.join(', ');
  $('setup').innerHTML=setup.map(part=>`<section><div><h3>${esc(part.title)}</h3><p>${esc(part.why)}</p></div><ul>${part.needs.map(x=>`<li${x.ok?' data-ok':x.optional?' data-optional':''}><span>${esc(x.name)}</span><b>${x.ok?'Girildi':x.optional?'İsteğe bağlı':'Eksik'}</b></li>`).join('')}</ul></section>`).join('');
  $('mailTest').hidden=!mail;
  const rows=[['Hesap',n.users],['Son 7 günde açılan',n.users_week],['Yenilik maili isteyen',n.mails],['Plus üye',n.plus],['İptal etmiş, süresi dolmamış',n.leaving],['Ödemesi alınamayan',n.unpaid],['Hediye Plus',n.gifts],['Son 30 günde gelen',n.money.map(m=>`${money(m)} (${m.payments} ödeme)`).join(', ')||'Yok']];
  $('numbers').innerHTML=rows.map(([a,b])=>`<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('');
  $('problems').innerHTML=n.problems.length?'<ul>'+n.problems.map(p=>`<li>${esc(day(p.received_at))}: ${esc(p.note)}</li>`).join('')+'</ul>':'<p>Uyarı yok.</p>';
  $('panel').hidden=false;
}
const load=()=>ask('/api/admin/status').then(paint).catch(error=>{$('state').textContent=error.message});
$('gift').addEventListener('submit',async event=>{
  event.preventDefault();const f=event.currentTarget.elements;
  try{const {until}=await ask('/api/admin/gift',{name:f.name.value.trim(),days:Number(f.days.value)});await load();$('note').textContent='Verildi. Son gün: '+day(until)}
  catch(error){$('note').textContent=error.message}
});
$('mailTest').addEventListener('submit',async event=>{
  event.preventDefault();const f=event.currentTarget,button=f.querySelector('button');
  button.disabled=true;$('mailNote').textContent='Gönderiliyor…';
  try{await ask('/api/admin/mail-test',{to:f.elements.to.value.trim()});$('mailNote').textContent='Mail yola çıktı. Gelen kutunda yoksa spam klasörüne bak.'}catch(error){$('mailNote').textContent=error.message}
  button.disabled=false;
});
load();
})();
