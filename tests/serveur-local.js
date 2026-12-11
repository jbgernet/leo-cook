// Serveur de test : exécute Code.gs avec des bouchons, sur http://localhost:8765
const http = require('http'); const { charger } = require('./mock');
const s = charger({ CODE_ADMIN: 'ADMIN-TEST' }); s.installer();
s.sheets['Foyers'][1][2] = 'ROTHTEST';
http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    let out; try { out = s.handle_(JSON.parse(b || '{}')).text; } catch (e) { out = JSON.stringify({ ok: false, erreur: String(e) }); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(out);
  });
}).listen(8765, () => console.log('serveur de test prêt'));
