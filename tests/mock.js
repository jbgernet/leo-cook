// Bouchons minimalistes des services Apps Script, pour tester Code.gs hors de Google.
const fs = require('fs'), vm = require('vm');
function charger(props) {
  const data = JSON.parse(fs.readFileSync(__dirname + '/fixture.json', 'utf8'));
  const sheets = {};
  for (const [nom, rows] of Object.entries(data)) {
    const w = Math.max(...rows.map(r => r.length));
    sheets[nom] = rows.map(r => { const x = r.slice(); while (x.length < w) x.push(''); return x; });
  }
  // Comme Sheets : une apostrophe en tête force le texte et n'est pas affichée.
  const txt = x => { x = String(x); return x.startsWith("'") ? x.slice(1) : x; };
  const mkSheet = nom => {
    const g = sheets[nom];
    const width = () => Math.max(0, ...g.map(r => r.length));
    const pad = () => { const w = width(); g.forEach(r => { while (r.length < w) r.push(''); }); };
    return {
      getLastRow: () => { let n = g.length; while (n > 0 && g[n-1].join('') === '') n--; return n; },
      getLastColumn: () => { let c = 0; g.forEach(r => r.forEach((v, j) => { if (v !== '') c = Math.max(c, j + 1); })); return c; },
      getRange: (r, c, nr = 1, nc = 1) => ({
        getDisplayValues: () => { const o = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push(String((g[r-1+i] || [])[c-1+j] ?? '')); o.push(row); } return o; },
        getValues: function () { return this.getDisplayValues(); },
        setValues: v => { v.forEach((row, i) => { while (g.length < r + i) g.push([]); row.forEach((x, j) => { g[r-1+i][c-1+j] = txt(x); }); }); pad(); },
        setValue: x => { while (g.length < r) g.push([]); g[r-1][c-1] = txt(x); pad(); },
      }),
      appendRow: row => { const n = mkSheet(nom).getLastRow(); g.splice(n, 0, row.map(txt)); pad(); },
      deleteRow: l => { g.splice(l - 1, 1); },
    };
  };
  const ctx = {
    SpreadsheetApp: { getActive: () => ({ getSheetByName: n => sheets[n] ? mkSheet(n) : null }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperties: o => Object.assign(props, o), deleteProperty: k => { delete props[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ setMimeType: () => ({ text: t }) }) },
    Utilities: { formatDate: (d, tz, f) => f === 'yyyy-MM' ? '2026-12' : '2026-12-11 10:00' },
    Logger: { log: m => ctx._log.push(m) }, _log: [], console,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(__dirname + '/../apps-script/Code.gs', 'utf8'), ctx);
  ctx.appel = p => JSON.parse(ctx.handle_(p).text);
  ctx.sheets = sheets;
  return ctx;
}
module.exports = { charger };
