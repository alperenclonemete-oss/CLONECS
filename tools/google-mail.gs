// vantap.app'in mailleri bu kodla senin Google mailinden çıkar.
// Yalnızca mail gönderebilir. Posta kutunu okuyamaz.
function doPost(e) {
  try {
    var m = JSON.parse(e.postData.contents);
    var anahtar = PropertiesService.getScriptProperties().getProperty('ANAHTAR');
    if (anahtar && m.key !== anahtar) {
      return cevap({ ok: false });
    }
    gonder(m.to, m.subject, m.text, m.html);
    return cevap({ ok: true });
  } catch (hata) {
    console.error(hata);
    return cevap({ ok: false });
  }
}

function gonder(kime, konu, metin, sayfa) {
  var ben = Session.getEffectiveUser().getEmail();
  var ara = 'vantap' + Utilities.getUuid();
  var mail = [
    'From: vantap <' + ben + '>',
    'To: ' + String(kime).replace(/[\r\n]/g, ''),
    'Subject: =?UTF-8?B?' + kodla(konu) + '?=',
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + ara + '"',
    '',
    '--' + ara,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    bol(kodla(metin)),
    '--' + ara,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    bol(kodla(sayfa)),
    '--' + ara + '--'
  ].join('\r\n');
  var ham = Utilities.base64EncodeWebSafe(mail);
  Gmail.Users.Messages.send({ raw: ham }, 'me');
}

function kodla(yazi) {
  return Utilities.base64Encode(yazi, Utilities.Charset.UTF_8);
}

function bol(yazi) {
  return yazi.match(/.{1,76}/g).join('\r\n');
}

function cevap(sonuc) {
  var cikti = ContentService.createTextOutput(JSON.stringify(sonuc));
  return cikti.setMimeType(ContentService.MimeType.JSON);
}

// İzin vermek için bir kez çalıştır. Kendi adresine bir deneme maili atar.
function izinVer() {
  var ben = Session.getEffectiveUser().getEmail();
  gonder(ben, 'vantap denemesi', 'Çalışıyor.', '<p>Çalışıyor.</p>');
  console.log('Gönderildi: ' + ben);
}
