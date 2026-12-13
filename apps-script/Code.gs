/**
 * Leo Cook — serveur Apps Script
 *
 * Le serveur fait le lien entre l'app (GitHub Pages) et le Google Sheet « Leo Cook — données ».
 * Il vérifie le code de chaque demande et ne renvoie que le socle commun et les données du foyer.
 *
 * Réglage unique (Projet > Paramètres > Propriétés du script) :
 *   CODE_ADMIN = code administrateur (jamais écrit dans le Sheet ni sur GitHub)
 * Les codes des foyers sont dans l'onglet Foyers (colonne Code), que seul le propriétaire du Sheet voit.
 */

var SOCLE = 'socle';

/* ---------- Entrées HTTP ---------- */

function doGet(e) {
  return handle_(e && e.parameter ? e.parameter : {});
}

function doPost(e) {
  var p = {};
  try { p = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, erreur: 'Requête illisible.' }); }
  return handle_(p);
}

function handle_(p) {
  try {
    if (p.action === 'importSocle') {
      var lockI = LockService.getScriptLock();
      lockI.waitLock(30000);
      try { var resI = importSocle_(p); resI.ok = true; return json_(resI); } finally { lockI.releaseLock(); }
    }
    var who = identifier_(p.code);
    if (!who) return json_({ ok: false, erreur: 'Code inconnu.' });
    var action = p.action || 'donnees';
    var fn = ACTIONS[action];
    if (!fn) return json_({ ok: false, erreur: 'Action inconnue.' });
    if (fn.admin && who.role !== 'admin') return json_({ ok: false, erreur: 'Réservé à l\'administrateur.' });
    var res;
    if (fn.ecrit) {
      var lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try { res = fn.run(who, p); } finally { lock.releaseLock(); }
    } else {
      res = fn.run(who, p);
    }
    res.ok = true;
    return json_(res);
  } catch (err) {
    return json_({ ok: false, erreur: String(err && err.message || err) });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Identification ---------- */

function identifier_(code) {
  code = String(code || '').trim();
  if (!code) return null;
  var admin = PropertiesService.getScriptProperties().getProperty('CODE_ADMIN');
  if (admin && code === admin) return { role: 'admin', foyer: SOCLE };
  var foyers = lire_('Foyers');
  for (var i = 0; i < foyers.length; i++) {
    if (foyers[i]['Code'] && String(foyers[i]['Code']).trim() === code) return { role: 'foyer', foyer: foyers[i]['ID'] };
  }
  return null;
}

/* ---------- Accès au Sheet ---------- */

function feuille_(nom) {
  var sh = SpreadsheetApp.getActive().getSheetByName(nom);
  if (!sh) throw new Error('Onglet introuvable : ' + nom);
  return sh;
}

function entetes_(nom) {
  var sh = feuille_(nom);
  return sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
}

/** Lit un onglet en objets {entête: valeur affichée}. Ajoute _ligne (numéro de ligne). */
function lire_(nom) {
  var sh = feuille_(nom);
  var n = sh.getLastRow(), c = sh.getLastColumn();
  if (n < 2) return [];
  var vals = sh.getRange(1, 1, n, c).getDisplayValues();
  var h = vals[0], out = [];
  for (var i = 1; i < vals.length; i++) {
    var row = vals[i];
    if (row.join('') === '') continue;
    var o = { _ligne: i + 1 };
    for (var j = 0; j < h.length; j++) if (h[j]) o[h[j]] = row[j];
    out.push(o);
  }
  return out;
}

function ajouter_(nom, obj) {
  var h = entetes_(nom);
  feuille_(nom).appendRow(h.map(function (k) { return obj[k] === undefined ? '' : texte_(obj[k]); }));
}

function modifier_(nom, ligne, obj) {
  var h = entetes_(nom), sh = feuille_(nom);
  var cur = sh.getRange(ligne, 1, 1, h.length).getValues()[0];
  var row = h.map(function (k, j) { return obj[k] === undefined ? cur[j] : texte_(obj[k]); });
  sh.getRange(ligne, 1, 1, h.length).setValues([row]);
}

function supprimerLignes_(nom, lignes) {
  var sh = feuille_(nom);
  lignes.sort(function (a, b) { return b - a; }).forEach(function (l) { sh.deleteRow(l); });
}

/** Les textes qui commencent par = + - @ sont écrits tels quels, jamais comme formules. */
function texte_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  v = String(v);
  // Les dates et les nombres saisis restent du texte, pour être relus tels quels (pas de conversion selon la langue du Sheet).
  return /^[=+\-@]/.test(v) || /^\d{4}-\d{2}-\d{2}/.test(v) ? "'" + v : v;
}

function maintenant_() {
  return Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd HH:mm');
}

function nouvelId_(nom, prefixe) {
  var max = 0;
  lire_(nom).forEach(function (r) {
    var m = String(r['ID'] || '').match(/^[A-Z]+(\d+)$/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  var n = String(max + 1);
  while (n.length < 3) n = '0' + n;
  return prefixe + n;
}

function sienne_(who, foyer) {
  return who.role === 'admin' ? foyer === SOCLE : foyer === who.foyer;
}

/* ---------- Actions ---------- */

var ACTIONS = {

  /** Tout ce que l'app affiche, filtré pour ce foyer. */
  donnees: { run: function (who, p) {
    var recettes = lire_('Recettes').filter(function (r) {
      return r['Foyer'] === SOCLE || r['Foyer'] === who.foyer;
    });
    // Un foyer qui a sa propre version d'une recette du socle ne voit que sa version.
    var remplacees = {};
    recettes.forEach(function (r) { if (r['Foyer'] === who.foyer && r['Recette d\'origine']) remplacees[r['Recette d\'origine']] = true; });
    recettes = recettes.filter(function (r) { return !(r['Foyer'] === SOCLE && remplacees[r['ID']]); });
    var ids = {};
    recettes.forEach(function (r) { ids[r['ID']] = true; });
    var res = {
      role: who.role,
      foyer: who.foyer,
      profil: null,
      aliments: lire_('Aliments'),
      alertes: lire_('Alertes'),
      reperes: lire_('Repères'),
      recettes: recettes,
      ingredients: lire_('Ingrédients').filter(function (i) { return ids[i['Recette']]; }),
      introductions: [], aEviter: [], courses: [], commentaires: []
    };
    var mine = function (r) { return r['Foyer'] === who.foyer; };
    if (who.role === 'foyer') {
      var f = lire_('Foyers').filter(function (x) { return x['ID'] === who.foyer; })[0];
      res.profil = { id: f['ID'], nom: f['Nom'], prenom: f['Prénom de l\'enfant'], naissance: f['Date de naissance'] };
      res.introductions = lire_('Introductions').filter(mine);
      res.aEviter = lire_('À éviter').filter(mine);
      res.courses = lire_('Courses').filter(mine);
      res.commentaires = lire_('Commentaires').filter(mine);
      if (!p.sansVisite) ajouter_('Visites', { 'Date': maintenant_(), 'Foyer': who.foyer, 'Recette consultée': '' });
    } else {
      // L'administrateur voit les avis de tous les foyers sur le socle.
      var socle = {};
      lire_('Recettes').forEach(function (r) { if (r['Foyer'] === SOCLE) socle[r['ID']] = true; });
      res.commentaires = lire_('Commentaires').filter(function (c) { return socle[c['Recette']]; });
    }
    // Les codes ne sortent jamais du serveur.
    return res;
  }},

  /** Note la consultation d'une recette dans le journal des visites. */
  visite: { ecrit: true, run: function (who, p) {
    if (who.role === 'foyer') ajouter_('Visites', { 'Date': maintenant_(), 'Foyer': who.foyer, 'Recette consultée': p.recette || '' });
    return {};
  }},

  profil: { ecrit: true, run: function (who, p) {
    if (who.role !== 'foyer') throw new Error('Réservé aux foyers.');
    var f = lire_('Foyers').filter(function (x) { return x['ID'] === who.foyer; })[0];
    modifier_('Foyers', f._ligne, { 'Prénom de l\'enfant': p.prenom || '', 'Date de naissance': p.naissance || '' });
    return {};
  }},

  /** Crée ou met à jour l'introduction d'un aliment pour ce foyer. p.supprimer = true pour l'effacer. */
  introduction: { ecrit: true, run: function (who, p) {
    if (who.role !== 'foyer') throw new Error('Réservé aux foyers.');
    var rows = lire_('Introductions').filter(function (r) { return r['Foyer'] === who.foyer && r['Aliment'] === p.aliment; });
    if (p.supprimer) { supprimerLignes_('Introductions', rows.map(function (r) { return r._ligne; })); return {}; }
    var obj = { 'Foyer': who.foyer, 'Aliment': p.aliment, 'Date de première fois': p.date || '', 'Réaction': p.reaction || '',
      'Note': p.note || '', '2e fois': p.fois2 || '', '3e fois': p.fois3 || '' };
    if (rows.length) modifier_('Introductions', rows[0]._ligne, obj); else ajouter_('Introductions', obj);
    return {};
  }},

  /** Coche d'un coup plusieurs aliments déjà mangés. */
  introductionsLot: { ecrit: true, run: function (who, p) {
    if (who.role !== 'foyer') throw new Error('Réservé aux foyers.');
    var deja = {};
    lire_('Introductions').forEach(function (r) { if (r['Foyer'] === who.foyer) deja[r['Aliment']] = true; });
    (p.aliments || []).forEach(function (a) {
      if (!deja[a]) ajouter_('Introductions', { 'Foyer': who.foyer, 'Aliment': a, 'Note': 'déjà goûté avant l\'app' });
    });
    return {};
  }},

  aEviter: { ecrit: true, run: function (who, p) {
    if (who.role !== 'foyer') throw new Error('Réservé aux foyers.');
    var rows = lire_('À éviter').filter(function (r) { return r['Foyer'] === who.foyer && r['Aliment'] === p.aliment; });
    if (p.supprimer) { supprimerLignes_('À éviter', rows.map(function (r) { return r._ligne; })); return {}; }
    if (!rows.length) ajouter_('À éviter', { 'Foyer': who.foyer, 'Aliment': p.aliment, 'Motif': p.motif || '', 'Ajouté le': maintenant_() });
    return {};
  }},

  /** Remplace toute la liste de courses du foyer. */
  courses: { ecrit: true, run: function (who, p) {
    if (who.role !== 'foyer') throw new Error('Réservé aux foyers.');
    var anciennes = lire_('Courses').filter(function (r) { return r['Foyer'] === who.foyer; }).map(function (r) { return r._ligne; });
    supprimerLignes_('Courses', anciennes);
    (p.articles || []).forEach(function (a) {
      ajouter_('Courses', { 'Foyer': who.foyer, 'Ingrédient': a.ingredient, 'Quantité': a.quantite, 'Unité': a.unite,
        'Rayon': a.rayon, 'Recette': a.recette, 'Acheté': a.achete ? 'oui' : '' });
    });
    return {};
  }},

  commentaire: { ecrit: true, run: function (who, p) {
    if (who.role !== 'foyer') throw new Error('Réservé aux foyers.');
    var rows = lire_('Commentaires').filter(function (r) { return r['Foyer'] === who.foyer && r['Recette'] === p.recette; });
    var obj = { 'Foyer': who.foyer, 'Recette': p.recette, 'Note (1 à 5)': p.note || '', 'Commentaire': p.commentaire || '', 'Date': maintenant_() };
    if (rows.length) modifier_('Commentaires', rows[0]._ligne, obj); else ajouter_('Commentaires', obj);
    return {};
  }},

  /**
   * Enregistre une recette.
   * - Foyer : crée une recette privée, ou modifie la sienne. Modifier une recette du socle crée sa propre version.
   * - Administrateur : crée ou modifie une recette du socle.
   * p.recette = {id?, titre, age, portions, unite, saisons, etapes, adaptation, notes, source, lien}
   * p.ingredients = [{quantite, unite, ingredient, rayon}]
   */
  recette: { ecrit: true, run: function (who, p) {
    var r = p.recette || {};
    if (!r.titre) throw new Error('Titre manquant.');
    var toutes = lire_('Recettes');
    var existante = r.id ? toutes.filter(function (x) { return x['ID'] === r.id; })[0] : null;
    var cible = null, origine = '';
    if (existante && sienne_(who, existante['Foyer'])) cible = existante;
    else if (existante && existante['Foyer'] === SOCLE && who.role === 'foyer') origine = existante['ID'];
    else if (existante) throw new Error('Cette recette ne vous appartient pas.');
    var obj = {
      'Foyer': who.role === 'admin' ? SOCLE : who.foyer,
      'Recette d\'origine': cible ? cible['Recette d\'origine'] : origine,
      'Titre': r.titre, 'Âge minimum (mois)': r.age || '', 'Portions': r.portions || '', 'Unité': r.unite || '',
      'Saisons': r.saisons || '', 'Étapes': r.etapes || '', 'Adaptation par âge': r.adaptation || '',
      'Notes': r.notes || '', 'Source': r.source || '', 'Lien': r.lien || '', 'Ajoutée le': maintenant_()
    };
    var id;
    if (cible) { id = cible['ID']; modifier_('Recettes', cible._ligne, obj); }
    else { id = nouvelId_('Recettes', 'R'); obj['ID'] = id; ajouter_('Recettes', obj); }
    var vieux = lire_('Ingrédients').filter(function (i) { return i['Recette'] === id; }).map(function (i) { return i._ligne; });
    supprimerLignes_('Ingrédients', vieux);
    (p.ingredients || []).forEach(function (i) {
      ajouter_('Ingrédients', { 'Recette': id, 'Quantité': i.quantite, 'Unité': i.unite, 'Ingrédient': i.ingredient, 'Rayon': i.rayon });
    });
    return { id: id };
  }},

  supprimerRecette: { ecrit: true, run: function (who, p) {
    var r = lire_('Recettes').filter(function (x) { return x['ID'] === p.id; })[0];
    if (!r || !sienne_(who, r['Foyer'])) throw new Error('Cette recette ne vous appartient pas.');
    supprimerLignes_('Ingrédients', lire_('Ingrédients').filter(function (i) { return i['Recette'] === p.id; }).map(function (i) { return i._ligne; }));
    supprimerLignes_('Recettes', [r._ligne]);
    return {};
  }},

  /* ----- Administrateur ----- */

  suivi: { admin: true, run: function () {
    var foyers = lire_('Foyers'), visites = lire_('Visites');
    var mois = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM');
    var titres = {};
    lire_('Recettes').forEach(function (r) { titres[r['ID']] = r['Titre']; });
    return { foyers: foyers.map(function (f) {
      var v = visites.filter(function (x) { return x['Foyer'] === f['ID']; });
      var jours = {}, compte = {};
      v.forEach(function (x) {
        if (String(x['Date']).indexOf(mois) === 0) jours[String(x['Date']).slice(0, 10)] = true;
        if (x['Recette consultée']) compte[x['Recette consultée']] = (compte[x['Recette consultée']] || 0) + 1;
      });
      var top = Object.keys(compte).sort(function (a, b) { return compte[b] - compte[a]; }).slice(0, 5)
        .map(function (k) { return { recette: titres[k] || k, vues: compte[k] }; });
      return { id: f['ID'], nom: f['Nom'], derniereVisite: v.length ? v[v.length - 1]['Date'] : '',
        joursCeMois: Object.keys(jours).length, recettesPlusVues: top };
    }) };
  }},

  /** Crée un foyer et renvoie son code, à transmettre aux parents. */
  nouveauFoyer: { admin: true, ecrit: true, run: function (who, p) {
    if (!p.nom) throw new Error('Nom du foyer manquant.');
    var code = genererCode_();
    var id = nouvelId_('Foyers', 'F');
    ajouter_('Foyers', { 'ID': id, 'Nom': p.nom, 'Code': code, 'Créé le': maintenant_().slice(0, 10) });
    return { id: id, code: code };
  }}
};

function genererCode_() {
  var lettres = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', s = '';
  for (var i = 0; i < 8; i++) s += lettres.charAt(Math.floor(Math.random() * lettres.length));
  return s;
}


/* ---------- Catégories des recettes (étiquettes du site d'origine) ---------- */

/**
 * À lancer une fois depuis l'éditeur Apps Script : lit, sur chaque page d'origine (cuisinez-pour-bebe.fr),
 * les étiquettes de la recette (moment, régime, type) et les écrit dans la colonne « Catégories ».
 * Le travail se poursuit tout seul, par tranches de 4 minutes, jusqu'à la dernière recette.
 */
function etiqueterRecettes() {
  var debut = Date.now();
  var sh = feuille_('Recettes');
  var h = entetes_('Recettes');
  var col = h.indexOf('Catégories');
  if (col < 0) { sh.getRange(1, sh.getLastColumn() + 1).setValue('Catégories'); h = entetes_('Recettes'); col = h.indexOf('Catégories'); }
  var a_faire = lire_('Recettes').filter(function (r) {
    return !r['Catégories'] && /cuisinez-pour-bebe\.fr/.test(r['Lien'] || '');
  });
  var faites = 0;
  for (var k = 0; k < a_faire.length && Date.now() - debut < 4 * 60 * 1000; k += 20) {
    var lot = a_faire.slice(k, k + 20);
    var reps = UrlFetchApp.fetchAll(lot.map(function (r) { return { url: r['Lien'], muteHttpExceptions: true, followRedirects: true }; }));
    reps.forEach(function (rep, j) {
      var cats = rep.getResponseCode() === 200 ? etiquettesDe_(rep.getContentText()) : '';
      sh.getRange(lot[j]._ligne, col + 1).setValue(cats || 'aucune');
      faites++;
    });
  }
  var reste = a_faire.length - faites;
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'etiqueterRecettes') ScriptApp.deleteTrigger(t); });
  if (reste > 0) ScriptApp.newTrigger('etiqueterRecettes').timeBased().after(60 * 1000).create();
  Logger.log(faites + ' recette(s) étiquetée(s), ' + reste + ' restante(s)' + (reste ? ' : la suite se lance seule dans une minute.' : '. Terminé.'));
  return { faites: faites, reste: reste };
}

/** Étiquettes « moment-…, regime-…, type-… » lues dans les classes de l'article de la page. */
function etiquettesDe_(html) {
  var m = String(html).match(/<article[^>]*class="([^"]*)"/i);
  if (!m) return '';
  var garder = m[1].split(/\s+/).filter(function (c) { return /^(moment|regime|type)-/.test(c) && c !== 'type-recettes'; });
  return garder.filter(function (c, i) { return garder.indexOf(c) === i; }).join(' ');
}

/* ---------- Import en lot dans le socle (temporaire) ---------- */

/**
 * À lancer depuis l'éditeur Apps Script : ouvre l'import pendant 3 heures et affiche un jeton dans le journal.
 * Le jeton ne sert qu'à importSocle (ajout de recettes au socle) ; il ne donne accès à rien d'autre.
 */
function ouvrirImport() {
  var jeton = genererCode_() + genererCode_();
  PropertiesService.getScriptProperties().setProperties({
    IMPORT_JETON: jeton, IMPORT_FIN: String(Date.now() + 3 * 3600 * 1000)
  });
  Logger.log('Jeton d\'import (valable 3 heures) : ' + jeton);
}

/** À lancer quand l'import est terminé : le jeton cesse immédiatement de fonctionner. */
function fermerImport() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty('IMPORT_JETON');
  props.deleteProperty('IMPORT_FIN');
  Logger.log('Import fermé.');
}

/**
 * p.recettes = [{cle, titre, age, portions, unite, etapes, notes, source, lien, decision}]
 * p.ingredients = [{cle, quantite, unite, ingredient, rayon}]
 * Les ID sont attribués ici. Une recette dont le lien est déjà dans le socle est ignorée.
 */
function importSocle_(p) {
  var props = PropertiesService.getScriptProperties();
  var jeton = props.getProperty('IMPORT_JETON'), fin = Number(props.getProperty('IMPORT_FIN') || 0);
  if (!jeton || String(p.jeton || '') !== jeton || Date.now() > fin) throw new Error('Import fermé ou jeton invalide.');
  var recettes = lire_('Recettes');
  var liens = {}, max = 0;
  recettes.forEach(function (r) {
    if (r['Foyer'] === SOCLE && r['Lien']) liens[r['Lien']] = r['ID'];
    var m = String(r['ID'] || '').match(/^R(\d+)$/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  var hR = entetes_('Recettes'), hI = entetes_('Ingrédients');
  var lignesR = [], lignesI = [], ids = {}, ignorees = [];
  (p.recettes || []).forEach(function (r) {
    if (!r.titre || !r.cle) return;
    if (r.lien && liens[r.lien]) { ignorees.push(r.lien); return; }
    max++;
    var n = String(max); while (n.length < 3) n = '0' + n;
    var id = 'R' + n;
    ids[r.cle] = id;
    if (r.lien) liens[r.lien] = id;
    var obj = {
      'ID': id, 'Foyer': SOCLE, 'Titre': r.titre, 'Âge minimum (mois)': r.age || '', 'Portions': r.portions || '',
      'Unité': r.unite || '', 'Saisons': '', 'Étapes': r.etapes || '', 'Adaptation par âge': '',
      'Décision': r.decision || 'Garder', 'Notes': r.notes || '', 'Source': r.source || '', 'Lien': r.lien || '',
      'Recette d\'origine': '', 'Ajoutée le': r.date || maintenant_().slice(0, 10)
    };
    lignesR.push(hR.map(function (k) { return obj[k] === undefined ? '' : texte_(obj[k]); }));
  });
  (p.ingredients || []).forEach(function (i) {
    var id = ids[i.cle];
    if (!id) return;
    var obj = { 'Recette': id, 'Quantité': i.quantite || '', 'Unité': i.unite || '', 'Ingrédient': i.ingredient || '', 'Rayon': i.rayon || '' };
    lignesI.push(hI.map(function (k) { return obj[k] === undefined ? '' : texte_(obj[k]); }));
  });
  if (lignesR.length) { var sR = feuille_('Recettes'); sR.getRange(sR.getLastRow() + 1, 1, lignesR.length, hR.length).setValues(lignesR); }
  if (lignesI.length) { var sI = feuille_('Ingrédients'); sI.getRange(sI.getLastRow() + 1, 1, lignesI.length, hI.length).setValues(lignesI); }
  return { ajoutees: lignesR.length, ingredients: lignesI.length, ignorees: ignorees, ids: ids };
}

/**
 * À lancer une fois depuis l'éditeur Apps Script, après avoir renseigné CODE_ADMIN :
 * ajoute les colonnes manquantes et crée le code du foyer Roth. Le code s'affiche dans le journal d'exécution.
 */
function installer() {
  var recettes = feuille_('Recettes');
  var h = entetes_('Recettes');
  ['Recette d\'origine', 'Ajoutée le'].forEach(function (col) {
    if (h.indexOf(col) < 0) { recettes.getRange(1, recettes.getLastColumn() + 1).setValue(col); h.push(col); }
  });
  lire_('Foyers').forEach(function (f) {
    if (!f['Code']) {
      var code = genererCode_();
      modifier_('Foyers', f._ligne, { 'Code': code });
      Logger.log('Code du foyer ' + f['Nom'] + ' (' + f['ID'] + ') : ' + code);
    } else {
      Logger.log('Code du foyer ' + f['Nom'] + ' (' + f['ID'] + ') : déjà défini');
    }
  });
  if (!PropertiesService.getScriptProperties().getProperty('CODE_ADMIN')) {
    Logger.log('Attention : CODE_ADMIN n\'est pas encore défini dans les propriétés du script.');
  }
}
