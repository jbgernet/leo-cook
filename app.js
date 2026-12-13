'use strict';
/* Leo Cook — application web (GitHub Pages).
   Les données viennent du serveur Apps Script ; l'app n'invente aucune information de santé :
   elle affiche ce qui est dans le Sheet (aliments, alertes, repères), avec la source. */

const CFG = window.CONFIG || {};

/* ---------- Stockage local ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem('lc_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('lc_' + k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem('lc_' + k); } catch (e) {} }
};
let CODE = store.get('code', '');
let DATA = null;
store.del('data');   // ancien cache (trop petit pour tout le socle : il gardait une version partielle)

/* Cache des données sur le téléphone : IndexedDB (localStorage ne contient pas ~2 500 recettes). */
const cache = {
  _db: null,
  ouvrir() {
    if (this._db) return this._db;
    this._db = new Promise((ok, ko) => {
      try { const r = indexedDB.open('leo-cook', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); }
      catch (e) { ko(e); }
    });
    return this._db;
  },
  async get(k) { try { const db = await this.ouvrir(); return await new Promise(ok => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => ok(q.result || null); q.onerror = () => ok(null); }); } catch (e) { return null; } },
  async set(k, v) { try { const db = await this.ouvrir(); db.transaction('kv', 'readwrite').objectStore('kv').put(v, k); } catch (e) {} },
  async del(k) { try { const db = await this.ouvrir(); db.transaction('kv', 'readwrite').objectStore('kv').delete(k); } catch (e) {} }
};

const S = {
  tab: store.get('tab', 'recettes'),
  q: '', vue: 'age',                        // recettes
  aq: '', acat: '', afiltre: 'tous',      // aliments
  lot: null,                              // mode « cocher plusieurs » : Set de noms
  tranche: null,                          // repères
  open: null, portions: null,             // recette ouverte
  aliment: null,                          // fiche aliment ouverte
  form: null,                             // formulaire de recette
  suivi: null
};

/* ---------- Utilitaires ---------- */
const $ = id => document.getElementById(id);
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/[’]/g, "'").trim();
const plat = s => norm(s).replace(/[^a-z0-9]+/g, ' ').trim();
/** Comme plat(), mais garde les accents (même longueur que plat()). */
const platA = s => String(s || '').toLowerCase().normalize('NFC').replace(/œ/g, 'oe').replace(/æ/g, 'ae')
  .replace(/[^a-z0-9à-öø-ÿ]+/g, ' ').trim();
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = s => { const n = parseFloat(String(s == null ? '' : s).replace(',', '.')); return isNaN(n) ? null : n; };
const isAdmin = () => DATA && DATA.role === 'admin';
/** Les sources ne sont affichées aux parents que lorsqu'il s'agit de l'ANSES. */
const srcAnses = s => /anses/i.test(String(s || '')) ? '<div class="src">Source : ANSES</div>' : '';
/** Retire des textes affichés les mentions internes (décisions prises pendant la construction de l'app). */
const pourParents = t => String(t || '')
  .replace(/Herbes et épices : le PDF Introduction des aliments par âge les indique conseillées à partir de 6 mois \(rien à 4 mois\) ; recette gardée dès 4 mois selon la page/g, 'Herbes et épices : conseillées à partir de 6 mois')
  .replace(/Recette gardée à partir de 6 mois, alors que la page indique dès 4 mois/g, 'Recette proposée à partir de 6 mois')
  .replace(/\s*\((?:règle de l'app, )?décision du \d{1,2}\/\d{1,2}\/\d{4}\)/g, '')
  .replace(/ \(règle de l'app\)/g, '');
const prenomEnfant = () => (DATA && DATA.profil && String(DATA.profil.prenom || '').trim()) || '';
const aujourdhui = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

function toast(t, ms) {
  let el = $('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.textContent = t; el.className = 'show';
  clearTimeout(toast._t); toast._t = setTimeout(() => { el.className = ''; }, ms || 3200);
}

/** Lit une date « 2026-06-01 » ou « 01/06/2026 ». */
function lireDate(s) {
  s = String(s || '').trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return new Date(+m[1], +m[2] - 1, +m[3]);
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) return new Date(+m[3], +m[2] - 1, +m[1]);
  return null;
}
const versIso = s => { const d = lireDate(s); return d ? d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') : ''; };
function dateFr(s) {
  const d = lireDate(s); if (!d) return s || '';
  const m = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  return d.getDate() + ' ' + m[d.getMonth()] + ' ' + d.getFullYear();
}

/* ---------- Âge de l'enfant ---------- */
function ageMois() {
  const p = DATA && DATA.profil; if (!p) return null;
  const d = lireDate(p.naissance); if (!d) return null;
  const n = new Date();
  let m = (n.getFullYear() - d.getFullYear()) * 12 + (n.getMonth() - d.getMonth());
  if (n.getDate() < d.getDate()) m--;
  return Math.max(0, m);
}
function ageTexte(m) {
  if (m == null) return '';
  if (m < 24) return m + ' mois';
  const a = Math.floor(m / 12), r = m % 12;
  return a + ' ans' + (r ? ' et ' + r + ' mois' : '');
}
const TRANCHES = ['4 à 6 mois', '6 à 8 mois', '9 à 12 mois', '1 à 2 ans', '2 à 3 ans'];
function trancheDe(m) {
  if (m == null) return TRANCHES[0];
  if (m < 6) return TRANCHES[0]; if (m < 9) return TRANCHES[1]; if (m < 12) return TRANCHES[2]; if (m < 24) return TRANCHES[3];
  return TRANCHES[4];
}
const ETAPES = ['Étape 1', 'Étape 2', 'Étape 3', 'Étape 4'];
const etapeDe = m => m == null ? null : m < 6 ? 0 : m < 9 ? 1 : m < 12 ? 2 : 3;
const periodeDe = m => m == null ? null : m < 6 ? '5e et 6e mois' : m < 12 ? '7e au 12e mois' : '1 an et +';

/* ---------- Serveur ---------- */
async function api(action, params) {
  if (!CFG.API_URL) throw new Error('Adresse du serveur manquante dans config.js.');
  const body = JSON.stringify(Object.assign({ code: CODE, action }, params || {}));
  const res = await fetch(CFG.API_URL, { method: 'POST', body, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' });
  const j = await res.json();
  if (!j.ok) throw new Error(j.erreur || 'Erreur du serveur.');
  return j;
}

async function charger(silencieux) {
  try {
    const d = await api('donnees', silencieux ? { sansVisite: true } : {});
    DATA = d; cache.set('data', d); indexer();
    // Si l'on est en train de taper une recherche, on ne remplace que la liste (le clavier reste ouvert).
    const actif = document.activeElement;
    if (actif && actif.type === 'search' && $('liste')) { if (S.tab === 'recettes' && !S.open) listeRecettes(); else if (S.tab === 'aliments' && !S.aliment) listeAliments(); else render(); }
    else render();
  } catch (e) {
    if (/Code inconnu/.test(e.message)) { deconnecter(); toast('Ce code n\'est pas reconnu.'); return; }
    if (!DATA) { $('app').innerHTML = '<div class="loading">Impossible de joindre le serveur.<br><button class="btn" onclick="charger()">Réessayer</button></div>'; }
    else toast('Hors connexion : dernières données connues.');
  }
}

/** Écrit sur le serveur puis recharge les données. */
async function ecrire(action, params, msg, attendre) {
  try {
    const r = await api(action, params);
    if (msg) toast(msg);
    const p = charger(true);
    if (attendre) await p;
    return r;
  } catch (e) {
    toast(/Failed to fetch|NetworkError|Load failed/.test(e.message) ? 'Pas de connexion : rien n\'a été enregistré.' : e.message, 4500);
    throw e;
  }
}

function deconnecter() { CODE = ''; DATA = null; store.del('code'); cache.del('data'); render(); }

/* ---------- Index : aliments, alertes ---------- */
let IDX = { aliments: [], alertes: [], ings: new Map(), recherche: new Map(), parAliment: null, analyses: new Map(), age: undefined };

function variantes(nom) {
  // « maïs (doux) » → « maïs » ; « semoule, boulgour » → « semoule », « boulgour »
  const base = String(nom).replace(/\(.*?\)/g, ' ');
  return base.split(',').map(x => plat(x)).filter(Boolean);
}
const motif = mots => new RegExp('(^| )' + mots.split(' ').map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(' ') + '($| )');
const motifPluriel = mots => new RegExp('(^| )' + mots.split(' ').map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[sx]?').join(' ') + '($| )');

function indexer() {
  if (!DATA) return;
  IDX.aliments = [];
  DATA.aliments.forEach(a => variantes(a['Nom']).forEach(v => IDX.aliments.push({ v, re: motifPluriel(v), a })));
  IDX.aliments.sort((x, y) => y.v.length - x.v.length);
  IDX.ings = new Map();
  DATA.ingredients.forEach(i => { const k = i['Recette']; if (!IDX.ings.has(k)) IDX.ings.set(k, []); IDX.ings.get(k).push(i); });
  IDX.recherche = new Map(DATA.recettes.map(r => [r['ID'], plat(r['Titre'] + ' ' + (IDX.ings.get(r['ID']) || []).map(i => i['Ingrédient']).join(' '))]));
  IDX.parAliment = null; IDX.analyses = new Map(); IDX.alimCache = new Map(); IDX.alerteCache = new Map(); IDX.cats = new Map();
  IDX.alertes = DATA.alertes.map(l => {
    const m = String(l['Âge concerné'] || '').match(/(\d+)/);
    return { l, max: /toujours/i.test(l['Âge concerné']) ? Infinity : m ? +m[1] : null,
      mots: String(l['Mots-clés des ingrédients'] || '').split(',').map(platA).filter(Boolean).map(a => ({ a, w: plat(a), re: new RegExp(motif(plat(a)).source, 'g') })) };
  });
}

/** Aliment de référence d'un ingrédient (le nom le plus long qui correspond). */
function alimentDe(ingredient) {
  const k = String(ingredient);
  if (IDX.alimCache && IDX.alimCache.has(k)) return IDX.alimCache.get(k);
  // Le texte entre parenthèses (précision, alternative) n'identifie pas l'aliment ; les alertes, elles, lisent tout.
  const t = ' ' + plat(k.replace(/\(.*?\)/g, ' ')) + ' ';
  const hit = IDX.aliments.find(x => x.re.test(t));
  const a = hit ? hit.a : null;
  if (IDX.alimCache) IDX.alimCache.set(k, a);
  return a;
}

/** Alertes qui concernent un texte (ingrédient ou nom d'aliment). */
function alertesDe(texte) {
  const k = String(texte || '');
  if (IDX.alerteCache && IDX.alerteCache.has(k)) return IDX.alerteCache.get(k);
  const res = alertesBrut(k);
  if (IDX.alerteCache) IDX.alerteCache.set(k, res);
  return res;
}
function alertesBrut(texte) {
  // « sans sel », « sans sucre » : une négation ne déclenche pas d'alerte.
  texte = String(texte || '').replace(/(^|[^\p{L}])sans\s+[\p{L}'’-]+/giu, '$1 ');
  const tA = ' ' + platA(texte) + ' ', t = ' ' + plat(texte) + ' ';
  // Sans accents, « pate » peut viser « pâté » (prudence) ; avec accents, il faut les mêmes (« pâte » ≠ « pâté »).
  const trouve = m => {
    m.re.lastIndex = 0; let r;
    while ((r = m.re.exec(t))) {
      const debut = r.index + r[1].length, morceau = tA.substr(debut, m.w.length);
      if (morceau === m.w || morceau === m.a) return true;
      m.re.lastIndex = r.index + 1;
    }
    return false;
  };
  return IDX.alertes.filter(x => x.mots.some(trouve));
}
/** Une alerte s'applique-t-elle à l'âge donné ? (âge inconnu : oui) */
const alerteActive = (x, m) => x.max === Infinity || x.max == null || m == null || m < x.max;

/* ---------- Aliments : statut selon l'âge ---------- */
const COLS = [['4 mois', 4], ['6 mois', 6], ['9 mois', 9], ['12 mois', 12]];
const intro = nom => DATA && DATA.introductions.find(i => i['Aliment'] === nom);
const evite = nom => DATA && DATA.aEviter.find(i => i['Aliment'] === nom);

function statut(a, m) {
  const vals = COLS.map(c => String(a[c[0]] || '').trim());
  const bloquante = alertesDe(a['Nom']).find(x => x.max !== Infinity && x.max != null && m != null && m < x.max);
  if (bloquante) return { k: 'non', t: 'à éviter à cet âge' };
  if (!vals.some(Boolean)) return { k: 'sans', t: 'âge non précisé' };
  if (m == null) return { k: 'sans', t: '' };
  let v = '';
  COLS.forEach((c, i) => { if (m >= c[1] && vals[i]) v = vals[i]; });
  if (m < 4) return { k: 'pas', t: 'pas encore' };
  if (v === 'conseillée') return { k: 'ok', t: 'conseillée' };
  if (v === 'possible') return { k: 'possible', t: 'possible' };
  const i = COLS.findIndex((c, j) => c[1] > m && vals[j]);
  return { k: 'pas', t: i >= 0 ? 'dès ' + COLS[i][0] : 'pas encore' };
}

/* ---------- Recettes ---------- */
const recette = id => DATA.recettes.find(r => r['ID'] === id);
const ingredientsDe = id => IDX.ings.get(id) || DATA.ingredients.filter(i => i['Recette'] === id);
const ageMin = r => num(r['Âge minimum (mois)']);

function analyse(r) {
  const m = ageMois();
  if (IDX.age !== m) { IDX.analyses = new Map(); IDX.age = m; }
  const c = IDX.analyses.get(r['ID']); if (c) return c;
  const res = analyseBrut(r, m); IDX.analyses.set(r['ID'], res); return res;
}
function analyseBrut(r, m) {
  const ings = ingredientsDe(r['ID']);
  const alim = new Map(), alertes = new Map();
  ings.forEach(i => {
    const a = alimentDe(i['Ingrédient']); if (a) alim.set(a['Nom'], a);
    alertesDe(i['Ingrédient']).forEach(x => { if (alerteActive(x, m)) alertes.set(x.l['ID'], x); });
  });
  const noms = [...alim.keys()];
  return {
    ings, alertes: [...alertes.values()],
    nouveaux: DATA.profil ? noms.filter(n => !intro(n)) : [],
    eviter: noms.filter(n => evite(n)),
    pasEncore: m == null ? [] : noms.filter(n => { const s = statut(alim.get(n), m); return s.k === 'pas' || s.k === 'non'; })
  };
}

/* ---------- Quantités ---------- */
const FRACS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
function qte(s) {
  s = String(s == null ? '' : s).trim(); if (!s) return null;
  if (FRACS[s]) return FRACS[s];
  return num(s);
}
function fmtQ(x, unite) {
  if (x == null) return '';
  const u = norm(unite);
  if (/^(g|ml|cl|kg|l)$/.test(u) && x >= 10) return String(Math.round(x));
  const r = Math.round(x * 4) / 4, e = Math.floor(r), f = r - e;
  const fr = { 0.25: '¼', 0.5: '½', 0.75: '¾' }[f];
  if (Math.abs(r - x) < 0.04 && fr) return (e ? e + ' ' : '') + fr;
  return String(Math.round(x * 10) / 10).replace('.', ',');
}
function ligneIng(i, facteur) {
  const q = qte(i['Quantité']);
  const quant = q == null ? String(i['Quantité'] || '') : fmtQ(q * facteur, i['Unité']);
  return [quant, i['Unité'], i['Ingrédient']].filter(x => String(x || '').trim()).join(' ');
}

/* ---------- Rendu général ---------- */
const ONGLETS = [['recettes', 'Recettes', '🍲'], ['aliments', 'Aliments', '🥕'], ['reperes', 'Repères', '📋'], ['courses', 'Courses', '🛒'], ['profil', 'Profil', '👶']];

function render() {
  if (!CODE) return renderConnexion();
  if (!DATA) { $('app').innerHTML = '<div class="loading">Chargement…</div>'; $('tabs').innerHTML = ''; return; }
  if (!IDX.aliments.length) indexer();
  const t = S.tab;
  $('tabs').innerHTML = ONGLETS.map(o => `<button class="${t === o[0] ? 'on' : ''}" onclick="onglet('${o[0]}')"><span>${o[2]}</span>${o[1]}</button>`).join('');
  if (S.form) return renderForm();
  if (t === 'recettes') return S.open ? renderRecette() : renderRecettes();
  if (t === 'aliments') return S.aliment ? renderAliment() : renderAliments();
  if (t === 'reperes') return renderReperes();
  if (t === 'courses') return renderCourses();
  return renderProfil();
}
function onglet(t) { S.tab = t; store.set('tab', t); S.open = null; S.aliment = null; S.form = null; S.lot = null; render(); $('app').scrollTop = 0; }

function entete(titre, sous) {
  return `<header><h1>${titre}</h1>${sous ? `<div class="meta">${sous}</div>` : ''}</header>`;
}
function bandeauAge() {
  const m = ageMois();
  if (isAdmin()) return '';
  if (m == null) return `<div class="note">Renseignez la date de naissance de l'enfant dans l'onglet Profil pour adapter les recettes et les aliments à son âge.</div>`;
  return '';
}

/* ---------- Connexion ---------- */
function renderConnexion() {
  $('tabs').innerHTML = '';
  $('app').innerHTML = `<div class="login">
    <img src="icons/icon-192.png" alt="" width="96" height="96">
    <h1>Leo Cook</h1>
    <p class="meta">Entrez le code de votre foyer.</p>
    <input class="field" id="code" autocomplete="off" autocapitalize="characters" placeholder="Code" onkeydown="if(event.key==='Enter')seConnecter()">
    <button class="btn plein" onclick="seConnecter()">Entrer</button>
  </div>`;
}
async function seConnecter() {
  const c = $('code').value.trim(); if (!c) return;
  CODE = c; store.set('code', c);
  $('app').innerHTML = '<div class="loading">Chargement…</div>';
  await charger();
}

/* ---------- Recettes : catégories ---------- */
const CATEGORIES = [['plat', 'Plats'], ['dessert', 'Desserts'], ['gouter', 'Goûters'], ['petitdej', 'Petit-déj'], ['compote', 'Compotes'],
  ['vegetarien', 'Végétarien'], ['viande', 'Viande'], ['poisson', 'Poisson'], ['finger', 'Finger food']];
const VIANDES = /\b(viande|boeuf|bœuf|veau|porc|agneau|mouton|poulet|dinde|canard|lapin|jambon|volaille|filet mignon|magret|steak|escalope|boudin|lardons?|saucisses?|chorizo|abats|foie|cuisse de|blanc de (poulet|dinde)|haché)\b/i;
const POISSONS = /\b(poissons?|saumon|cabillaud|colin|lieu|merlan|truite|maquereaux?|sardines?|thon|lotte|dorade|daurade|limande|églefin|eglefin|bar|sole|merlu|flétan|crevettes?|gambas|moules?|saint-jacques|calamars?|seiche|poulpe|crabe|surimi)\b/i;
/** Catégories d'une recette : étiquettes de la page d'origine (colonne « Catégories »), complétées par ses ingrédients. */
function categoriesDe(r) {
  if (IDX.cats.has(r['ID'])) return IDX.cats.get(r['ID']);
  const tags = String(r['Catégories'] || '').toLowerCase(), c = new Set();
  if (/moment-(midi|soir|dejeuner|diner)/.test(tags)) c.add('plat');
  if (/dessert/.test(tags)) c.add('dessert');
  if (/gouter/.test(tags)) c.add('gouter');
  if (/petit-dej/.test(tags)) c.add('petitdej');
  if (/finger/.test(tags)) c.add('finger');
  if (/compote/i.test(r['Titre'])) c.add('compote');
  // Viande, poisson, végétarien : d'après les ingrédients (moules à muffins et « noix de beurre » exclus).
  const ings = ingredientsDe(r['ID']).map(i => String(i['Ingrédient']).replace(/\(.*?\)/g, ' ')).filter(t => !/moules? (à|en|de silicone)|bouillon/i.test(t));
  const viande = /avec-viande/.test(tags) || ings.some(t => VIANDES.test(t)), poisson = /avec-poisson/.test(tags) || ings.some(t => POISSONS.test(t));
  if (viande) c.add('viande');
  if (poisson) c.add('poisson');
  if (!viande && !poisson && (/vegetarien|vegan/.test(tags) || ings.length)) c.add('vegetarien');
  IDX.cats.set(r['ID'], c);
  return c;
}

/* ---------- Recettes : liste ---------- */
const PAGE = 40;
/** Recherche : on ne redessine que la liste (le champ garde le clavier), après une courte pause de frappe. */
function chercher(champ, valeur) {
  S[champ] = valeur; S.lim = PAGE;
  clearTimeout(chercher._t);
  chercher._t = setTimeout(() => champ === 'q' ? listeRecettes() : listeAliments(), 180);
}
function recettesFiltrees() {
  const m = ageMois(), q = plat(S.q);
  let rs = DATA.recettes;
  const plusTard = r => m != null && ageMin(r) != null && ageMin(r) > m;
  const nTard = rs.filter(plusTard).length, nAge = rs.length - nTard;
  const vue = m == null ? 'tout' : (S.vue === 'tard' && !nTard ? 'age' : S.vue);
  if (vue === 'age') rs = rs.filter(r => !plusTard(r));
  if (vue === 'tard') rs = rs.filter(plusTard);
  if (S.cat) rs = rs.filter(r => categoriesDe(r).has(S.cat));
  if (q) { const mots = q.split(' '); rs = rs.filter(r => { const t = IDX.recherche.get(r['ID']) || ''; return mots.every(w => t.includes(w)); }); }
  // Adaptées : les recettes dont l'âge minimum est le plus proche de l'âge de l'enfant d'abord.
  rs = rs.slice().sort((a, b) => (vue === 'tard' ? (ageMin(a) - ageMin(b)) : vue === 'age' ? ((ageMin(b) || 0) - (ageMin(a) || 0)) : 0) || a['Titre'].localeCompare(b['Titre'], 'fr'));
  return { rs, vue, nTard, nAge, m };
}
function renderRecettes() {
  const { vue, nTard, nAge, m } = recettesFiltrees();
  const prenom = DATA.profil && DATA.profil.prenom;
  $('app').innerHTML = entete('Recettes', isAdmin() ? 'Administrateur' : (prenom ? 'Pour ' + esc(prenom) + (m != null ? ', ' + ageTexte(m) : '') : '')) + `<main>
    ${bandeauAge()}
    <input class="field" type="search" placeholder="Rechercher une recette ou un ingrédient" value="${esc(S.q)}" oninput="chercher('q',this.value)">
    ${m != null ? `<div class="toggles">
      <button class="tog ${vue === 'age' ? 'on' : ''}" onclick="S.vue='age';S.lim=PAGE;renderRecettes()">Adaptées à ${ageTexte(m)} (${nAge})</button>
      ${nTard ? `<button class="tog ${vue === 'tard' ? 'on' : ''}" onclick="S.vue='tard';S.lim=PAGE;renderRecettes()">Pour plus tard (${nTard})</button>` : ''}
      <button class="tog ${vue === 'tout' ? 'on' : ''}" onclick="S.vue='tout';S.lim=PAGE;renderRecettes()">Toutes</button></div>` : ''}
    <div class="chips">${[['', 'Tout']].concat(CATEGORIES.filter(([k]) => DATA.recettes.some(r => categoriesDe(r).has(k))))
      .map(([k, l]) => `<button class="chip ${(S.cat || '') === k ? 'on' : ''}" onclick="S.cat='${k}';S.lim=PAGE;renderRecettes()">${l}</button>`).join('')}</div>
    <div id="liste"></div>
    <button class="btn" onclick="nouvelleRecette()">+ Ajouter une recette</button>
  </main>`;
  listeRecettes();
}
function listeRecettes() {
  const el = $('liste'); if (!el) return;
  const { rs } = recettesFiltrees(), lim = S.lim || PAGE;
  el.innerHTML = (S.q ? `<div class="meta">${rs.length} recette${rs.length > 1 ? 's' : ''}</div>` : '')
    + (rs.slice(0, lim).map(carteRecette).join('') || '<div class="empty">Aucune recette.</div>')
    + (rs.length > lim ? `<button class="btn" onclick="S.lim=(S.lim||PAGE)+PAGE*2;listeRecettes()">Afficher plus (${rs.length - lim} autres)</button>` : '');
}
function carteRecette(r) {
  const a = analyse(r), m = ageMois(), am = ageMin(r);
  const badges = [];
  if (am != null) badges.push(`<span class="tag">dès ${ageTexte(am)}</span>`);
  if (r['Foyer'] !== 'socle') badges.push('<span class="tag bleu">notre recette</span>');
  if (a.eviter.length) badges.push(`<span class="tag rouge">⚠ ${esc(a.eviter.join(', '))}</span>`);
  if (a.alertes.length) badges.push(`<span class="tag orange">${a.alertes.length} alerte${a.alertes.length > 1 ? 's' : ''}</span>`);
  if (a.nouveaux.length) badges.push(`<span class="tag vert">${a.nouveaux.length > 1 ? a.nouveaux.length + ' nouveaux aliments' : '1 nouvel aliment'}</span>`);
  return `<div class="card" onclick="ouvrir('${r['ID']}')"><h2>${esc(r['Titre'])}</h2><div class="tags">${badges.join('')}</div></div>`;
}

/* ---------- Recette : détail ---------- */
function ouvrir(id) {
  S.open = id; const r = recette(id); S.portions = num(r['Portions']) || 1;
  render(); $('app').scrollTop = 0;
  if (!isAdmin()) api('visite', { recette: id }).catch(() => {});
}
function renderRecette() {
  const r = recette(S.open);
  if (!r) { S.open = null; return render(); }
  const a = analyse(r), base = num(r['Portions']) || 1, f = S.portions / base, m = ageMois();
  const mien = isAdmin() ? r['Foyer'] === 'socle' : r['Foyer'] === DATA.foyer;
  const avis = DATA.commentaires.filter(c => c['Recette'] === r['ID']);
  const monAvis = !isAdmin() && avis[0];
  const dec = String(r['Décision'] || '');
  const E = decouperEtapes(r['Étapes']);
  const adapt = String(r['Adaptation par âge'] || '').trim();
  $('app').innerHTML = `<header><button class="back" onclick="S.open=null;render()">‹ Recettes</button><h1>${esc(r['Titre'])}</h1>
    <div class="meta">${ageMin(r) != null ? 'Dès ' + ageTexte(ageMin(r)) : 'Âge non précisé'}${r['Saisons'] ? ' · ' + esc(r['Saisons']) : ''}</div></header><main>
    ${a.eviter.length ? `<div class="alerte rouge"><b>À éviter pour votre enfant :</b> ${esc(a.eviter.join(', '))}.</div>` : ''}
    ${m != null && ageMin(r) != null && ageMin(r) > m ? `<div class="alerte rouge">Recette prévue à partir de ${ageTexte(ageMin(r))}.</div>` : ''}
    ${a.pasEncore.length ? `<div class="alerte orange"><b>Pas encore indiqué à ${ageTexte(m)} :</b> ${esc(a.pasEncore.join(', '))}. Voir leur fiche dans l'onglet Aliments.</div>` : ''}
    ${a.alertes.map(x => `<div class="alerte orange">${esc(x.l['Message'])}${srcAnses(x.l['Source'])}</div>`).join('')}
    ${/sel retir/i.test(dec) ? '<div class="alerte bleu">Prélevez la part de l\'enfant avant d\'ajouter le sel.</div>' : ''}
    ${/exception/i.test(dec) ? `<div class="alerte bleu">Recette gardée par exception : ${esc(dec)}.</div>` : ''}
    ${a.nouveaux.length ? `<div class="sec"><h3>Nouveaux aliments pour l'enfant</h3><div class="tags">${a.nouveaux.map(n => `<span class="tag vert" onclick="voirAliment('${esc(n).replace(/'/g, "\\'")}')">${esc(n)}</span>`).join('')}</div></div>` : ''}
    <div class="sec"><h3>Ingrédients</h3>
      <div class="portions"><button onclick="changerPortions(-1)">−</button>
        <b>${fmtQ(S.portions)} ${esc(r['Unité'] || '')}</b>
        <button onclick="changerPortions(1)">+</button></div>
      <ul class="ings">${a.ings.map(i => `<li>${esc(ligneIng(i, f))}</li>`).join('')}</ul>
      ${a.ings.length ? `<button class="btn" onclick="ajouterCourses()">🛒 Ajouter aux courses</button>` : ''}
    </div>
    ${E.groupes.some(g => g.etapes.length) ? `<div class="sec"><h3>Étapes</h3>${E.materiel ? `<p class="meta">${esc(E.materiel)}</p>` : ''}${E.groupes.filter(g => g.etapes.length).map(g => `${g.titre ? `<h4>${esc(g.titre)}</h4>` : ''}<ol class="etapes">${g.etapes.map(l => `<li>${esc(l)}</li>`).join('')}</ol>`).join('')}</div>` : ''}
    ${E.adaptations.length ? `<div class="sec"><h3>Adaptations pour bébé</h3>${E.adaptations.map((l, j) => `<p class="adapt ${j === adaptationActuelle(E.adaptations, m) ? 'actuel' : ''}">${esc(l)}</p>`).join('')}</div>` : ''}
    ${adapt ? `<div class="sec"><h3>Adaptation selon l'âge</h3><p class="pre">${esc(adapt)}</p></div>` : ''}
    ${r['Notes'] ? `<div class="sec"><h3>Notes</h3><p class="pre">${esc(pourParents(r['Notes']))}</p></div>` : ''}
    <div class="sec meta">Source : ${esc(r['Source'] || 'non précisée')}${r['Lien'] ? ` · <a href="${esc(r['Lien'])}" target="_blank" rel="noopener">voir la page</a>` : ''}</div>
    ${isAdmin() ? `<div class="sec"><h3>Avis des foyers</h3>${avis.map(c => `<div class="avis"><b>${esc(c['Foyer'])}</b> ${'★'.repeat(+c['Note (1 à 5)'] || 0)}<div>${esc(c['Commentaire'])}</div><div class="meta">${dateFr(c['Date'])}</div></div>`).join('') || '<div class="meta">Aucun avis.</div>'}</div>`
      : `<div class="sec"><h3>Notre avis</h3>
      <div class="etoiles">${[1, 2, 3, 4, 5].map(n => `<button class="${n <= (+((monAvis || {})['Note (1 à 5)']) || 0) ? 'on' : ''}" onclick="noter(${n})">★</button>`).join('')}</div>
      <textarea class="field" id="com" rows="2" placeholder="Un commentaire (l'enfant a aimé, à refaire…)">${esc((monAvis || {})['Commentaire'] || '')}</textarea>
      <button class="btn" onclick="enregistrerAvis()">Enregistrer l'avis</button></div>`}
    <div class="actions">
      <button class="btn" onclick="modifierRecette()">✏️ ${mien ? 'Modifier' : 'Modifier (créer notre version)'}</button>
      ${mien && (isAdmin() ? true : r['Foyer'] !== 'socle') ? `<button class="btn danger" onclick="supprimerRecette()">Supprimer</button>` : ''}
    </div>
  </main>`;
}
/**
 * Découpe le texte des étapes : ligne « Matériel : … », groupes titrés (« Pour la sauce : »),
 * et section « Adaptations pour bébé » mise à part (ce ne sont pas des étapes).
 */
function decouperEtapes(texte) {
  const res = { materiel: '', groupes: [{ titre: '', etapes: [] }], adaptations: [] };
  let dansAdapt = false;
  String(texte || '').split('\n').map(l => l.trim()).filter(Boolean).forEach(l => {
    if (/^Matériel\s*:/i.test(l)) { res.materiel = l; return; }
    const num = l.match(/^\d+\.\s*(.*)$/);
    if (!num) {
      if (/adaptation/i.test(l)) { dansAdapt = true; return; }
      dansAdapt = false;
      res.groupes.push({ titre: l.replace(/\s*:\s*$/, ''), etapes: [] }); return;
    }
    if (dansAdapt) res.adaptations.push(num[1]);
    else res.groupes[res.groupes.length - 1].etapes.push(num[1]);
  });
  return res;
}
/** Adaptation qui correspond à l'âge de l'enfant : la dernière dont l'âge (« dès 6/8 mois ») est atteint. */
function adaptationActuelle(liste, m) {
  if (m == null) return -1;
  let k = -1;
  liste.forEach((l, j) => {
    const x = l.match(/(?:dès|à partir de)\s*(\d+)(?:\s*\/\s*\d+)?\s*(mois|ans?)/i);
    if (x && (/an/i.test(x[2]) ? +x[1] * 12 : +x[1]) <= m) k = j;
  });
  return k;
}
function changerPortions(sens) {
  const base = num(recette(S.open)['Portions']) || 1, pas = base >= 2 ? 1 : 0.5;
  S.portions = Math.max(pas, S.portions + sens * pas); renderRecette();
}
async function noter(n) {
  const r = recette(S.open);
  await ecrire('commentaire', { recette: r['ID'], note: n, commentaire: ($('com') || {}).value || '' }, 'Avis enregistré.');
}
async function enregistrerAvis() {
  const r = recette(S.open), m = DATA.commentaires.find(c => c['Recette'] === r['ID']);
  await ecrire('commentaire', { recette: r['ID'], note: m ? m['Note (1 à 5)'] : '', commentaire: $('com').value }, 'Avis enregistré.');
}
async function supprimerRecette() {
  if (!confirm('Supprimer cette recette ? Cette action est définitive.')) return;
  await ecrire('supprimerRecette', { id: S.open }, 'Recette supprimée.', true);
  S.open = null; render();
}

/* ---------- Courses ---------- */
function ajouterCourses() {
  const r = recette(S.open), f = S.portions / (num(r['Portions']) || 1);
  const liste = articles();
  ingredientsDe(r['ID']).forEach(i => {
    const q = qte(i['Quantité']), ex = liste.find(x => norm(x.ingredient) === norm(i['Ingrédient']) && norm(x.unite) === norm(i['Unité']) && !x.achete);
    if (ex && q != null && qte(ex.quantite) != null) ex.quantite = Math.round((qte(ex.quantite) + q * f) * 100) / 100;
    else if (!ex) liste.push({ ingredient: i['Ingrédient'], quantite: q == null ? (i['Quantité'] || '') : Math.round(q * f * 100) / 100, unite: i['Unité'] || '', rayon: i['Rayon'] || 'Autres', recette: r['ID'], achete: false });
  });
  majCourses(liste, 'Ajouté à la liste de courses.');
}
/** Met à jour la liste tout de suite sur le téléphone, puis l'envoie au serveur (sans recharger toutes les données). */
function majCourses(liste, msg) {
  DATA.courses = liste.map(a => ({ 'Ingrédient': a.ingredient, 'Quantité': a.quantite, 'Unité': a.unite, 'Rayon': a.rayon, 'Recette': a.recette || '', 'Acheté': a.achete ? 'oui' : '' }));
  cache.set('data', DATA);
  if (msg) toast(msg);
  if (S.tab === 'courses') renderCourses();
  clearTimeout(majCourses._t);
  majCourses._t = setTimeout(() => api('courses', { articles: articles() }).catch(e => {
    toast(/Failed to fetch|NetworkError|Load failed/.test(e.message) ? 'Pas de connexion : la liste n\'a pas été enregistrée.' : e.message, 4500);
    charger(true);
  }), 400);
}
const articles = () => DATA.courses.map(c => ({ ingredient: c['Ingrédient'], quantite: c['Quantité'], unite: c['Unité'], rayon: c['Rayon'] || 'Autres', recette: c['Recette'], achete: c['Acheté'] === 'oui' }));
function parRayon(liste) {
  const g = {}; liste.forEach((a, i) => { (g[a.rayon || 'Autres'] = g[a.rayon || 'Autres'] || []).push(Object.assign({ i }, a)); });
  return Object.keys(g).sort((a, b) => a.localeCompare(b, 'fr')).map(k => [k, g[k]]);
}
const texteArticle = a => [qte(a.quantite) != null ? fmtQ(qte(a.quantite), a.unite) : a.quantite, a.unite, a.ingredient].filter(x => String(x || '').trim()).join(' ');
function renderCourses() {
  if (isAdmin()) { $('app').innerHTML = entete('Courses') + '<main><div class="empty">La liste de courses est propre à chaque foyer.</div></main>'; return; }
  const liste = articles();
  $('app').innerHTML = entete('Courses', 'Liste partagée entre les deux parents') + `<main>
    ${liste.length ? parRayon(liste).map(([ray, as]) => `<div class="sec"><h3>${esc(ray)}</h3>${as.map(a => `<label class="ligne ${a.achete ? 'fait' : ''}"><input type="checkbox" ${a.achete ? 'checked' : ''} onchange="cocher(${a.i},this.checked)"> ${esc(texteArticle(a))}</label>`).join('')}</div>`).join('')
      : '<div class="empty">La liste est vide. Ajoutez les ingrédients d\'une recette depuis sa fiche.</div>'}
    ${liste.length ? `<div class="actions"><button class="btn plein" onclick="partager()">Partager la liste</button>
      <button class="btn" onclick="viderAchetes()">Retirer les articles achetés</button>
      <button class="btn danger" onclick="viderTout()">Vider la liste</button></div>` : ''}
  </main>`;
}
function cocher(i, v) {
  const l = articles(); l[i].achete = v;
  majCourses(l);
}
function viderAchetes() { majCourses(articles().filter(a => !a.achete), 'Articles achetés retirés.'); }
function viderTout() { if (confirm('Vider toute la liste de courses ?')) majCourses([], 'Liste vidée.'); }
async function partager() {
  const txt = 'Courses Leo Cook\n' + parRayon(articles().filter(a => !a.achete)).map(([r, as]) => '\n' + r + '\n' + as.map(a => '- ' + texteArticle(a)).join('\n')).join('\n');
  if (navigator.share) { try { await navigator.share({ title: 'Courses', text: txt }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(txt); toast('Liste copiée : collez-la dans WhatsApp ou un mail.'); }
  catch (e) { prompt('Copiez la liste :', txt); }
}

/* ---------- Formulaire de recette ---------- */
function nouvelleRecette() { S.form = { titre: '', age: '', portions: '', unite: 'portions', saisons: '', ingredients: '', etapes: '', adaptation: '', notes: '', source: '', lien: '' }; render(); }
function modifierRecette() {
  const r = recette(S.open);
  S.form = { id: r['ID'], titre: r['Titre'], age: r['Âge minimum (mois)'], portions: r['Portions'], unite: r['Unité'], saisons: r['Saisons'],
    ingredients: ingredientsDe(r['ID']).map(i => [i['Quantité'], i['Unité'], i['Ingrédient']].filter(x => String(x || '').trim()).join(' ')).join('\n'),
    etapes: r['Étapes'], adaptation: r['Adaptation par âge'], notes: r['Notes'], source: r['Source'], lien: r['Lien'] };
  render(); $('app').scrollTop = 0;
}
const UNITES = ['g', 'kg', 'ml', 'cl', 'l', 'c. à café', 'c. à soupe', 'pincée', 'gousse', 'poignée', 'tranche', 'boîte'];
/** « 200 g farine » → {quantite: 200, unite: 'g', ingredient: 'farine'} */
function lireLigne(l) {
  l = l.trim(); if (!l) return null;
  const m = l.match(/^(\d+(?:[.,]\d+)?|[½¼¾⅓⅔])\s+(.*)$/);
  if (!m) return { quantite: '', unite: '', ingredient: l };
  let reste = m[2], unite = '';
  const u = UNITES.slice().sort((a, b) => b.length - a.length).find(x => norm(reste).startsWith(norm(x) + ' '));
  if (u) { unite = u; reste = reste.slice(u.length).trim(); }
  reste = reste.replace(/^d['e]\s*/i, '');
  return { quantite: m[1].replace(',', '.'), unite, ingredient: reste };
}
function renderForm() {
  const F = S.form, champ = (k, lab, type, aide) => `<label class="lbl">${lab}</label>${type === 'area'
    ? `<textarea class="field" rows="${k === 'etapes' || k === 'ingredients' ? 7 : 3}" oninput="S.form.${k}=this.value">${esc(F[k] || '')}</textarea>`
    : `<input class="field" ${type ? `type="${type}"` : ''} value="${esc(F[k] || '')}" oninput="S.form.${k}=this.value">`}${aide ? `<div class="hint">${aide}</div>` : ''}`;
  const r = F.id && recette(F.id), version = r && !isAdmin() && r['Foyer'] === 'socle';
  $('app').innerHTML = `<header><button class="back" onclick="S.form=null;render()">‹ Annuler</button><h1>${F.id ? 'Modifier la recette' : 'Nouvelle recette'}</h1>
    ${version ? '<div class="meta">Vous créez votre propre version : la recette d\'origine reste inchangée pour les autres foyers.</div>' : ''}</header><main>
    ${champ('titre', 'Titre')}
    ${champ('age', 'Âge minimum (en mois)', 'number', 'Tel qu\'indiqué par la source de la recette.')}
    <div class="deux">${champ('portions', 'Portions', 'number')}${champ('unite', 'Unité des portions')}</div>
    ${champ('ingredients', 'Ingrédients', 'area', 'Un par ligne, par exemple : 200 g carotte')}
    ${champ('etapes', 'Étapes', 'area', 'Une étape par ligne.')}
    ${champ('adaptation', 'Adaptation selon l\'âge', 'area')}
    ${champ('saisons', 'Saisons')}
    ${champ('notes', 'Notes', 'area')}
    ${champ('source', 'Source')}
    ${champ('lien', 'Lien', 'url')}
    <button class="btn plein" onclick="enregistrerRecette()">Enregistrer</button>
  </main>`;
}
async function enregistrerRecette() {
  const F = S.form; if (!F.titre.trim()) return toast('Le titre est obligatoire.');
  const ingredients = String(F.ingredients || '').split('\n').map(lireLigne).filter(Boolean).map(i => {
    const ex = F.id && ingredientsDe(F.id).find(x => norm(x['Ingrédient']) === norm(i.ingredient));
    return Object.assign(i, { rayon: ex ? ex['Rayon'] : '' });
  });
  const r = await ecrire('recette', { recette: Object.assign({}, F), ingredients }, 'Recette enregistrée.', true);
  S.form = null; S.open = r.id; S.portions = num(recette(r.id)['Portions']) || 1; render();
}

/* ---------- Aliments ---------- */
const CATS = () => [...new Set(DATA.aliments.map(a => a['Catégorie']))];
function alimentsFiltres() {
  const m = ageMois(), q = plat(S.aq);
  let as = DATA.aliments.slice();
  if (S.acat) as = as.filter(a => a['Catégorie'] === S.acat);
  if (q) as = as.filter(a => plat(a['Nom']).includes(q));
  const f = S.afiltre;
  if (!isAdmin()) {
    if (f === 'gouter') as = as.filter(a => !intro(a['Nom']) && ['ok', 'possible'].includes(statut(a, m).k));
    if (f === 'gouts') as = as.filter(a => intro(a['Nom']));
    if (f === 'eviter') as = as.filter(a => evite(a['Nom']));
  }
  if (f === 'allergenes') as = as.filter(a => a['Allergène majeur']);
  return as;
}
function listeAliments() {
  const el = $('liste'); if (!el) return;
  el.innerHTML = alimentsFiltres().map(a => ligneAliment(a, ageMois(), S.lot)).join('') || '<div class="empty">Aucun aliment.</div>';
}
function renderAliments() {
  const m = ageMois(), f = S.afiltre;
  const lot = S.lot;
  $('app').innerHTML = entete('Aliments', m != null ? 'Repères pour ' + ageTexte(m) : '') + `<main>
    ${bandeauAge()}
    <input class="field" type="search" placeholder="Rechercher un aliment" value="${esc(S.aq)}" oninput="chercher('aq',this.value)">
    <div class="chips">${['', ...CATS()].map(c => `<button class="chip ${S.acat === c ? 'on' : ''}" onclick="S.acat='${esc(c)}';renderAliments()">${c ? esc(c) : 'Toutes'}</button>`).join('')}</div>
    <div class="chips">${(isAdmin() ? [['tous', 'Tous'], ['allergenes', 'Allergènes']] : [['tous', 'Tous'], ['gouter', 'À faire goûter'], ['gouts', 'Déjà goûtés'], ['allergenes', 'Allergènes'], ['eviter', 'À éviter']])
      .map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" onclick="S.afiltre='${k}';renderAliments()">${l}</button>`).join('')}</div>
    ${!isAdmin() ? (lot ? `<div class="note">Cochez les aliments que l'enfant a déjà mangés, puis enregistrez.<div class="actions"><button class="btn plein" onclick="enregistrerLot()">Enregistrer (${lot.size})</button><button class="btn" onclick="S.lot=null;renderAliments()">Annuler</button></div></div>`
      : `<button class="btn petit" onclick="S.lot=new Set();renderAliments()">Cocher plusieurs aliments déjà goûtés</button>`) : ''}
    <div class="liste" id="liste"></div>
  </main>`;
  listeAliments();
}
function ligneAliment(a, m, lot) {
  const s = statut(a, m), i = intro(a['Nom']), e = evite(a['Nom']), n = a['Nom'].replace(/'/g, "\\'");
  if (lot) {
    if (i) return `<div class="ali fait">✓ ${esc(a['Nom'])}</div>`;
    return `<label class="ali"><input type="checkbox" ${lot.has(a['Nom']) ? 'checked' : ''} onchange="this.checked?S.lot.add('${esc(n)}'):S.lot.delete('${esc(n)}');document.querySelector('.note .plein').textContent='Enregistrer ('+S.lot.size+')'"> ${esc(a['Nom'])}</label>`;
  }
  return `<div class="ali" onclick="voirAliment('${esc(n)}')"><span>${esc(a['Nom'])}${a['Allergène majeur'] ? ' <span class="pastille">allergène</span>' : ''}</span>
    <span>${e ? '<span class="st non">à éviter</span>' : i ? '<span class="st ok">✓ goûté</span>' : s.t ? `<span class="st ${s.k}">${esc(s.t)}</span>` : ''}</span></div>`;
}
async function enregistrerLot() {
  if (!S.lot.size) { S.lot = null; return renderAliments(); }
  await ecrire('introductionsLot', { aliments: [...S.lot] }, S.lot.size + ' aliment(s) enregistré(s).');
  S.lot = null; render();
}
function voirAliment(nom) { S.tab = 'aliments'; store.set('tab', 'aliments'); S.open = null; S.aliment = nom; S.alim = null; render(); $('app').scrollTop = 0; }

function renderAliment() {
  const a = DATA.aliments.find(x => x['Nom'] === S.aliment);
  if (!a) { S.aliment = null; return render(); }
  const m = ageMois(), s = statut(a, m), i = intro(a['Nom']) || {}, e = evite(a['Nom']);
  const al = alertesDe(a['Nom']);
  const recs = recettesAvec(a['Nom']);
  const catTexture = { 'Légumes': 'Légumes', 'Fruits': 'Fruits', 'Féculents': 'Féculents, céréales', 'Protéines animales': 'Viande, poisson, oeuf', 'Divers': null };
  const tex = catTexture[a['Catégorie']], et = etapeDe(m);
  const textures = tex ? DATA.reperes.filter(p => p['Thème'] === 'Textures' && p['Libellé'] === tex) : [];
  const ligne = (k, v) => v ? `<tr><th>${k}</th><td>${esc(v)}</td></tr>` : '';
  $('app').innerHTML = `<header><button class="back" onclick="S.aliment=null;render()">‹ Aliments</button><h1>${esc(a['Nom'])}</h1>
    <div class="meta">${esc(a['Catégorie'])}${a['Saison'] ? ' · ' + esc(a['Saison']) : ''}${s.t ? ` · <span class="st ${s.k}">${esc(s.t)}</span>` : ''}</div></header><main>
    ${e ? `<div class="alerte rouge"><b>Dans votre liste « à éviter »</b>${e['Motif'] ? ' : ' + esc(e['Motif']) : ''}.</div>` : ''}
    ${a['Règle retenue'] ? `<div class="alerte bleu">${esc(pourParents(a['Règle retenue']))}</div>` : ''}
    ${al.map(x => `<div class="alerte orange">${esc(x.l['Message'])}${x.max && x.max !== Infinity ? ` (${esc(x.l['Âge concerné']).toLowerCase()})` : ''}${srcAnses(x.l['Source'])}</div>`).join('')}
    <div class="sec"><h3>Quand l'introduire</h3>
      ${COLS.some(c => a[c[0]]) ? `<table class="ages"><tr>${COLS.map(c => `<th>${c[0]}</th>`).join('')}</tr><tr>${COLS.map(c => `<td class="st ${a[c[0]] === 'conseillée' ? 'ok' : a[c[0]] === 'possible' ? 'possible' : ''}">${esc(a[c[0]] || '–')}</td>`).join('')}</tr></table>
        <div class="hint">« possible » : introduction possible · « conseillée » : introduction conseillée.</div>` : '<p class="meta">Les sources ne donnent pas d\'âge d\'introduction pour cet aliment.</p>'}
      <table class="infos">${ligne('Quantité par jour', a['Quantité par jour'])}${ligne('Allergène majeur', a['Allergène majeur'])}</table>
      ${srcAnses(a['Source'] + ' ' + a['Règle retenue'])}
    </div>
    ${textures.length ? `<div class="sec"><h3>Textures (${esc(tex)})</h3><table class="infos">${textures.map((t, j) => `<tr class="${j === et ? 'actuel' : ''}"><th>${esc(t['Tranche ou période'].replace(/\s*\(.*\)/, ''))}</th><td>${esc(t['Texte'])}</td></tr>`).join('')}</table></div>` : ''}
    ${isAdmin() ? '' : `<div class="sec"><h3>Pour ${esc(prenomEnfant() || 'l\'enfant')}</h3>
      <label class="lbl">Première fois</label><input class="field" type="date" id="i_date" value="${esc(versIso(i['Date de première fois']))}">
      <label class="lbl">Réaction</label><select class="field" id="i_reac">${['', 'aucune', 'n\'a pas aimé', 'réaction à surveiller'].map(o => `<option ${o === (i['Réaction'] || '') ? 'selected' : ''}>${o}</option>`).join('')}</select>
      ${a['Allergène majeur'] ? `<div class="deux"><div><label class="lbl">2e fois</label><input class="field" type="date" id="i_2" value="${esc(versIso(i['2e fois']))}"></div><div><label class="lbl">3e fois</label><input class="field" type="date" id="i_3" value="${esc(versIso(i['3e fois']))}"></div></div>` : ''}
      <label class="lbl">Note</label><input class="field" id="i_note" value="${esc(i['Note'] || '')}">
      <div class="actions"><button class="btn plein" onclick="enregistrerIntro()">${i['Aliment'] ? 'Mettre à jour' : 'Marquer comme goûté'}</button>
      ${i['Aliment'] ? '<button class="btn" onclick="effacerIntro()">Pas encore goûté</button>' : ''}</div>
      <div class="actions">${e ? '<button class="btn" onclick="retirerEviter()">Retirer de la liste « à éviter »</button>' : '<button class="btn danger" onclick="ajouterEviter()">Ajouter à la liste « à éviter »</button>'}</div>
    </div>`}
    ${recs.length ? `<div class="sec"><h3>Recettes avec cet aliment (${recs.length})</h3>${recs.length > 5 ? `<div class="chips">${[['age', m != null ? 'Âge de ' + esc(prenomEnfant() || 'l\'enfant') + ' d\'abord' : 'Par âge'], ['croissant', 'Âge croissant'], ['az', 'A → Z']].map(([k, l]) => `<button class="chip ${(S.atri || 'age') === k ? 'on' : ''}" onclick="S.atri='${k}';S.alim=null;renderAliment()">${l}</button>`).join('')}</div>` : ''}<div id="recs-aliment">${listeRecsAliment(recs)}</div></div>` : ''}
  </main>`;
}
/** Recettes dont un ingrédient correspond à cet aliment (index construit une fois). */
function recettesAvec(nom) {
  if (!IDX.parAliment) {
    IDX.parAliment = new Map();
    DATA.recettes.forEach(r => {
      const vus = new Set();
      ingredientsDe(r['ID']).forEach(x => { const y = alimentDe(x['Ingrédient']); if (y && !vus.has(y['Nom'])) { vus.add(y['Nom']); if (!IDX.parAliment.has(y['Nom'])) IDX.parAliment.set(y['Nom'], []); IDX.parAliment.get(y['Nom']).push(r); } });
    });
  }
  return IDX.parAliment.get(nom) || [];
}
function listeRecsAliment(recs) {
  const m = ageMois(), tri = S.atri || 'age', lim = S.alim || 20;
  const am = r => ageMin(r) == null ? 0 : ageMin(r);
  const t = recs.slice().sort((a, b) => {
    if (tri === 'az') return a['Titre'].localeCompare(b['Titre'], 'fr');
    if (tri === 'croissant') return am(a) - am(b) || a['Titre'].localeCompare(b['Titre'], 'fr');
    // Âge de l'enfant d'abord : recettes adaptées, de l'âge minimum le plus proche au plus éloigné, puis « pour plus tard ».
    const ta = m != null && am(a) > m, tb = m != null && am(b) > m;
    if (ta !== tb) return ta ? 1 : -1;
    return (ta ? am(a) - am(b) : am(b) - am(a)) || a['Titre'].localeCompare(b['Titre'], 'fr');
  });
  return t.slice(0, lim).map(r => `<div class="card" onclick="S.tab='recettes';store.set('tab','recettes');S.aliment=null;ouvrir('${r['ID']}')"><h2>${esc(r['Titre'])}</h2><div class="tags">${ageMin(r) != null ? `<span class="tag ${m != null && ageMin(r) > m ? 'orange' : ''}">dès ${ageTexte(ageMin(r))}</span>` : ''}</div></div>`).join('')
    + (t.length > lim ? `<button class="btn" onclick="S.alim=${lim + 40};$('recs-aliment').innerHTML=listeRecsAliment(recettesAvec(S.aliment))">Afficher plus (${t.length - lim} autres)</button>` : '');
}
async function enregistrerIntro() {
  await ecrire('introduction', { aliment: S.aliment, date: $('i_date').value || aujourdhui(), reaction: $('i_reac').value, note: $('i_note').value,
    fois2: ($('i_2') || {}).value || '', fois3: ($('i_3') || {}).value || '' }, 'Enregistré.');
}
async function effacerIntro() { await ecrire('introduction', { aliment: S.aliment, supprimer: true }, 'Retiré des aliments goûtés.'); }
async function ajouterEviter() {
  const motifTxt = prompt('Pourquoi l\'éviter ? (par exemple : allergie détectée)', ''); if (motifTxt === null) return;
  await ecrire('aEviter', { aliment: S.aliment, motif: motifTxt }, 'Ajouté à la liste « à éviter ».');
}
async function retirerEviter() { await ecrire('aEviter', { aliment: S.aliment, supprimer: true }, 'Retiré de la liste « à éviter ».'); }

/* ---------- Repères ---------- */
function renderReperes() {
  const m = ageMois();
  if (!S.tranche) S.tranche = trancheDe(m);
  const t = S.tranche, idx = TRANCHES.indexOf(t);
  const age = [5, 7, 10, 18, 30][idx];   // âge représentatif de la tranche choisie
  const P = DATA.reperes;
  const repas = P.filter(p => p['Thème'] === 'Repas type' && p['Tranche ou période'] === t);
  const tex = P.filter(p => p['Thème'] === 'Textures' && String(p['Tranche ou période']).startsWith(ETAPES[etapeDe(age)]));
  const texG = P.filter(p => p['Thème'] === 'Textures' && p['Tranche ou période'] === 'Toutes tranches');
  const per = periodeDe(age);
  const div = P.filter(p => p['Thème'] === 'Tableau de diversification' && (String(p['Tranche ou période']).startsWith(per) || p['Tranche ou période'] === 'Toutes tranches'));
  const all = P.filter(p => p['Thème'] === 'Allergènes');
  const web = P.filter(p => p['Thème'] === 'Conseils (pages web)');
  const pages = [...new Set(web.map(p => p['Libellé'].split(' : ')[0]))];
  const bloc = (titre, rows, lab) => rows.length ? `<details class="sec" ${titre === 'Repas types' ? 'open' : ''}><summary><h3>${titre}</h3></summary>${rows.map(p => `<div class="rep"><b>${esc(lab(p))}</b><div>${esc(p['Texte'])}</div></div>`).join('')}${srcAnses(rows.map(p => p['Source'] + ' ' + p['Texte']).join(' '))}</details>` : '';
  $('app').innerHTML = entete('Repères', 'Repères nutritionnels, pas des règles : respectez l\'appétit de l\'enfant.') + `<main>
    <div class="chips">${TRANCHES.map(x => `<button class="chip ${x === t ? 'on' : ''}" onclick="S.tranche='${x}';renderReperes()">${x}</button>`).join('')}</div>
    ${bloc('Repas types', repas, p => p['Libellé'])}
    ${bloc('Textures', tex.concat(texG), p => p['Libellé'])}
    ${bloc('Tableau de diversification', div, p => p['Libellé'])}
    ${bloc('Allergènes', all, p => p['Libellé'])}
    ${pages.map(pg => bloc(esc(pg), web.filter(p => p['Libellé'].startsWith(pg + ' : ')), p => p['Libellé'].slice(pg.length + 3))).join('')}
  </main>`;
}

/* ---------- Profil ---------- */
function renderProfil() {
  if (isAdmin()) return renderAdmin();
  const p = DATA.profil || {}, m = ageMois();
  $('app').innerHTML = entete('Profil', 'Foyer ' + esc(p.nom || '')) + `<main>
    <div class="sec"><h3>L'enfant</h3>
      <label class="lbl">Prénom</label><input class="field" id="p_prenom" value="${esc(p.prenom || '')}">
      <label class="lbl">Date de naissance</label><input class="field" type="date" id="p_naiss" value="${esc(versIso(p.naissance))}">
      ${m != null ? `<div class="hint">Âge : ${ageTexte(m)}</div>` : ''}
      <button class="btn plein" onclick="enregistrerProfil()">Enregistrer</button>
    </div>
    <div class="sec"><h3>Aliments à éviter</h3>
      ${DATA.aEviter.length ? DATA.aEviter.map(e => `<div class="ali" onclick="voirAliment('${esc(e['Aliment']).replace(/'/g, "\\'")}')"><span>${esc(e['Aliment'])}</span><span class="meta">${esc(e['Motif'] || '')}</span></div>`).join('')
        : '<p class="meta">Aucun. Pour en ajouter un, ouvrez sa fiche dans l\'onglet Aliments.</p>'}
    </div>
    <div class="sec"><h3>Aliments goûtés</h3><p class="meta">${DATA.introductions.length} aliment(s) noté(s) comme goûté(s).</p></div>
    <div class="sec"><button class="btn" onclick="if(confirm('Se déconnecter de ce téléphone ?'))deconnecter()">Se déconnecter</button></div>
    <p class="hint">Les informations de santé de l'app ne remplacent pas l'avis de votre médecin.</p>
  </main>`;
}
async function enregistrerProfil() {
  await ecrire('profil', { prenom: $('p_prenom').value.trim(), naissance: $('p_naiss').value }, 'Profil enregistré.');
  S.tranche = null;
}
function renderAdmin() {
  $('app').innerHTML = entete('Administration') + `<main>
    <div class="sec"><h3>Suivi d'utilisation</h3><div id="suivi">${S.suivi ? tableSuivi() : '<button class="btn" onclick="chargerSuivi()">Afficher le suivi</button>'}</div></div>
    <div class="sec"><h3>Nouveau foyer</h3><input class="field" id="nf" placeholder="Nom du foyer"><button class="btn" onclick="creerFoyer()">Créer et obtenir son code</button><div id="nfres"></div></div>
    <div class="sec"><button class="btn" onclick="if(confirm('Se déconnecter ?'))deconnecter()">Se déconnecter</button></div>
  </main>`;
}
async function chargerSuivi() { try { S.suivi = (await api('suivi')).foyers; renderAdmin(); } catch (e) { toast(e.message); } }
const tableSuivi = () => `<table class="infos">${S.suivi.map(f => `<tr><th>${esc(f.nom)}</th><td>Dernière visite : ${esc(f.derniereVisite || 'jamais')}<br>Jours d'utilisation ce mois : ${f.joursCeMois}${f.recettesPlusVues.length ? '<br>Plus vues : ' + f.recettesPlusVues.map(r => esc(r.recette) + ' (' + r.vues + ')').join(', ') : ''}</td></tr>`).join('')}</table>`;
async function creerFoyer() {
  const n = $('nf').value.trim(); if (!n) return;
  try { const r = await api('nouveauFoyer', { nom: n }); $('nfres').innerHTML = `<div class="note">Foyer <b>${esc(n)}</b> créé. Code à transmettre : <b class="code">${esc(r.code)}</b></div>`; }
  catch (e) { toast(e.message); }
}

/* ---------- Démarrage ---------- */
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
(async () => {
  if (CODE) { const d = await cache.get('data'); if (d && !DATA) { DATA = d; indexer(); } }
  render();
  if (CODE) charger();
})();
