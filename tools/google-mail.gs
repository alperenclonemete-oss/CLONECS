// vantap.app'in mailleri bu betikle senin Google mailinden çıkar.
// Yalnızca mail gönderebilir. Posta kutunu okuyamaz.
function doPost(e) {
  try {
    var m = JSON.parse(e.postData.contents);
    MailApp.sendEmail({ to: m.to, subject: m.subject, body: m.text, htmlBody: m.html, name: 'vantap', noReply: true });
    return cevap({ ok: true });
  } catch (hata) {
    console.error(hata);
    return cevap({ ok: false });
  }
}

function cevap(sonuc) {
  return ContentService.createTextOutput(JSON.stringify(sonuc)).setMimeType(ContentService.MimeType.JSON);
}

// İzin vermek için bir kez çalıştır. Bugün kaç mail hakkın kaldığını yazar.
function izinVer() {
  console.log('Bugün kalan mail hakkı: ' + MailApp.getRemainingDailyQuota());
}
