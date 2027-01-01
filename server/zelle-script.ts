/**
 * The script an admin pastes into Google Apps Script, in the workshop's Google
 * account. It reads the bank's "sent you" emails and nothing else, and passes
 * them to the website. The admin page fills in SITE and KEY.
 */
export const zelleScript = (key: string) => `// Tells the website when a Zelle payment arrives.
// It only reads Bank of America's "sent you" emails. It never sends, changes or deletes email.
// Keep this private: KEY is the website's password for this script.

var SITE = '__SITE__';
var KEY = '${key}';

// Press Run once with "start" chosen. After that it runs by itself every minute.
function start() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  PropertiesService.getScriptProperties().deleteProperty('since');
  PropertiesService.getScriptProperties().deleteProperty('told');
  check();
  ScriptApp.newTrigger('check').timeBased().everyMinutes(1).create();
}

function check() {
  var saved = PropertiesService.getScriptProperties();
  var since = Number(saved.getProperty('since')) || Date.UTC(2026, 0, 1);
  var now = Date.now();
  var search = 'from:bankofamerica.com {"sent you" "paid you"} after:' + Math.floor(since / 1000);
  var emails = [];
  for (var from = 0; ; from += 100) {
    var threads = GmailApp.search(search, from, 100);
    GmailApp.getMessagesForThreads(threads).forEach(function (messages) {
      messages.forEach(function (m) {
        if (m.getDate().getTime() < since || !/(sent|paid) you \\$/i.test(m.getSubject()) || !/bankofamerica\\.com>?$/i.test(m.getFrom().trim())) return;
        emails.push({
          id: m.getId(), from: m.getFrom(), subject: m.getSubject(), at: m.getDate().getTime(),
          proof: String(m.getHeader('Authentication-Results') || '').slice(0, 1500),
          text: m.getPlainBody().replace(/https?:\\/\\/\\S+/g, '').slice(0, 1500)
        });
      });
    });
    if (threads.length < 100) break;
  }
  // Google limits how long scripts run each day, so most checks stop here. With nothing new,
  // the website still hears from this every 5 minutes, so it knows this is running.
  var last = JSON.parse(saved.getProperty('told') || '{"at":0,"newest":0}');
  var newest = emails.reduce(function (t, e) { return Math.max(t, e.at); }, 0);
  if (newest <= last.newest && now - last.at < 4.5 * 60 * 1000) return;
  for (var i = 0; i === 0 || i < emails.length; i += 15) {
    var answer = UrlFetchApp.fetch(SITE + '/api/zelle/emails', {
      method: 'post', contentType: 'application/json', headers: { 'x-zelle-key': KEY },
      payload: JSON.stringify({ emails: emails.slice(i, i + 15) }), muteHttpExceptions: true
    });
    if (answer.getResponseCode() !== 200) throw new Error('The website did not accept this (' + answer.getResponseCode() + '). It tries again in a minute.');
  }
  saved.setProperty('told', JSON.stringify({ at: now, newest: newest }));
  saved.setProperty('since', String(now - 2 * 24 * 60 * 60 * 1000));
  console.log('Done. Zelle emails passed on: ' + emails.length);
}
`;
