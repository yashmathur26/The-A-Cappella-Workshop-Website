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
  var began = Date.now();
  var saved = PropertiesService.getScriptProperties();
  var last = JSON.parse(saved.getProperty('told') || '{"at":0,"newest":0}');
  // Google limits how long scripts run each day, so this only looks at email when a parent is
  // on the Zelle page, and every 5 minutes anyway.
  var site = tell([]);
  var full = began - last.at > 4.5 * 60 * 1000;
  if (!full && !site.look) return;
  var today = new Date().toDateString();
  var quick = JSON.parse(saved.getProperty('quick') || '{}');
  if (quick.day !== today) quick = { day: today, ms: 0 };
  while (true) {
    var since = full ? Number(saved.getProperty('since')) || Date.UTC(2026, 0, 1) : last.newest - 10 * 60 * 1000;
    var emails = read(since).filter(function (e) { return full || e.at > last.newest; });
    for (var i = 0; i < emails.length; i += 15) site = tell(emails.slice(i, i + 15));
    last.newest = emails.reduce(function (t, e) { return Math.max(t, e.at); }, last.newest);
    if (full) {
      last.at = began;
      saved.setProperty('since', String(began - 2 * 24 * 60 * 60 * 1000));
    }
    saved.setProperty('told', JSON.stringify(last));
    if (emails.length) console.log('Done. Zelle emails passed on: ' + emails.length);
    full = false;
    // Someone is paying right now: keep looking until the next minute's check takes over.
    if (!site.hurry || quick.ms > 35 * 60 * 1000 || Date.now() - began > 48 * 1000) break;
    Utilities.sleep(4000);
  }
  quick.ms += Date.now() - began;
  saved.setProperty('quick', JSON.stringify(quick));
}

function read(since) {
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
    if (threads.length < 100) return emails;
  }
}

// Passes emails to the website, which answers whether a parent is waiting.
function tell(emails) {
  var answer = UrlFetchApp.fetch(SITE + '/api/zelle/emails', {
    method: 'post', contentType: 'application/json', headers: { 'x-zelle-key': KEY },
    payload: JSON.stringify({ emails: emails }), muteHttpExceptions: true
  });
  if (answer.getResponseCode() !== 200) throw new Error('The website did not accept this (' + answer.getResponseCode() + '). It tries again in a minute.');
  return JSON.parse(answer.getContentText());
}
`;
