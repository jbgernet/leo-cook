const assert = require('assert');
const { charger } = require('./mock');
let ok = 0; const t = (nom, f) => { f(); ok++; console.log('ok -', nom); };

const s = charger({ CODE_ADMIN: 'ADMIN-TEST' });
s.installer();
const codeRoth = s.sheets['Foyers'][1][2];
t('installer crée le code du foyer Roth et les colonnes manquantes', () => {
  assert.match(codeRoth, /^[A-Z2-9]{8}$/);
  assert.ok(s.sheets['Recettes'][0].includes("Recette d'origine"));
  assert.ok(s._log.some(l => l.includes('Roth')));
});
t('un code inconnu est refusé', () => {
  assert.strictEqual(s.appel({ code: 'FAUX' }).ok, false);
  assert.strictEqual(s.appel({}).ok, false);
});
const admin = { code: 'ADMIN-TEST' };
const nf = s.appel({ ...admin, action: 'nouveauFoyer', nom: 'Test B' });
const roth = { code: codeRoth }, b = { code: nf.code };
t("l'administrateur crée un deuxième foyer", () => { assert.ok(nf.ok); assert.strictEqual(nf.id, 'F002'); });
t('un foyer ne peut pas créer de foyer', () => { assert.strictEqual(s.appel({ ...roth, action: 'nouveauFoyer', nom: 'X' }).ok, false); });

const d = s.appel({ ...roth });
t('données du foyer : socle complet', () => {
  assert.ok(d.ok); assert.strictEqual(d.role, 'foyer'); assert.strictEqual(d.foyer, 'F001');
  assert.strictEqual(d.recettes.length, 17); assert.strictEqual(d.aliments.length, 175);
  assert.strictEqual(d.alertes.length, 17); assert.strictEqual(d.ingredients.length, 83);
});
t('aucun code ne sort du serveur', () => {
  const txt = JSON.stringify(d) + JSON.stringify(s.appel({ ...admin }));
  assert.ok(!txt.includes(codeRoth)); assert.ok(!txt.includes(nf.code)); assert.ok(!txt.includes('ADMIN-TEST'));
});
t('la consultation est notée dans les visites', () => { assert.ok(s.sheets['Visites'].some(r => r[1] === 'F001')); });

s.appel({ ...roth, action: 'profil', prenom: 'Léo', naissance: '2026-06-01' });
s.appel({ ...roth, action: 'introduction', aliment: 'carotte', date: '2026-12-01', reaction: 'aucune' });
s.appel({ ...roth, action: 'aEviter', aliment: 'kiwi', motif: 'plaques' });
s.appel({ ...roth, action: 'commentaire', recette: 'R003', note: 5, commentaire: 'Adoré' });
s.appel({ ...roth, action: 'courses', articles: [{ ingredient: 'carotte', quantite: 4, rayon: 'Légumes et herbes' }] });
const priv = s.appel({ ...roth, action: 'recette', recette: { titre: 'Purée maison', age: 6 }, ingredients: [{ quantite: 100, unite: 'g', ingredient: 'carotte' }] });
const version = s.appel({ ...roth, action: 'recette', recette: { id: 'R001', titre: 'Crumble (notre version)', age: 12 }, ingredients: [] });

const dR = s.appel({ ...roth, sansVisite: true }), dB = s.appel({ ...b, sansVisite: true });
t('profil, introductions, à éviter, avis, courses : visibles par le foyer', () => {
  assert.strictEqual(dR.profil.prenom, 'Léo');
  assert.strictEqual(dR.introductions.length, 1); assert.strictEqual(dR.aEviter.length, 1);
  assert.strictEqual(dR.commentaires.length, 1); assert.strictEqual(dR.courses.length, 1);
});
t("isolement : le foyer B ne voit rien du foyer Roth", () => {
  assert.strictEqual(dB.introductions.length, 0); assert.strictEqual(dB.aEviter.length, 0);
  assert.strictEqual(dB.commentaires.length, 0); assert.strictEqual(dB.courses.length, 0);
  assert.ok(!dB.recettes.some(r => r['ID'] === priv.id || r['ID'] === version.id));
  assert.ok(!JSON.stringify(dB).includes('Léo'));
});
t('une recette privée et une version propre : visibles seulement chez Roth', () => {
  assert.ok(dR.recettes.some(r => r['ID'] === priv.id));
  assert.ok(dR.recettes.some(r => r['ID'] === version.id));
  assert.ok(!dR.recettes.some(r => r['ID'] === 'R001'), "l'original est remplacé par la version de Roth");
  assert.ok(dB.recettes.some(r => r['ID'] === 'R001' && r['Titre'].startsWith('Crumble de butternut')), 'le socle reste intact pour B');
});
t("un foyer ne peut ni modifier ni supprimer la recette d'un autre", () => {
  assert.strictEqual(s.appel({ ...b, action: 'supprimerRecette', id: priv.id }).ok, false);
  const r = s.appel({ ...b, action: 'recette', recette: { id: priv.id, titre: 'Piratée' } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(s.appel({ ...b, action: 'supprimerRecette', id: 'R002' }).ok, false);
});
t("l'administrateur voit les avis des foyers sur le socle et le suivi", () => {
  const a = s.appel({ ...admin });
  assert.strictEqual(a.commentaires.length, 1);
  const su = s.appel({ ...admin, action: 'suivi' });
  assert.ok(su.foyers.find(f => f.id === 'F001').joursCeMois >= 1);
});
t('le suivi est réservé à l\'administrateur', () => { assert.strictEqual(s.appel({ ...roth, action: 'suivi' }).ok, false); });
t('un texte commençant par = est stocké comme texte', () => {
  s.appel({ ...roth, action: 'commentaire', recette: 'R002', commentaire: '=IMPORTXML("x")' });
  assert.ok(s.sheets['Commentaires'].some(r => r[3] === '=IMPORTXML("x")'));
  assert.strictEqual(s.texte_('=IMPORTXML("x")'), "'=IMPORTXML(\"x\")");
  assert.strictEqual(s.texte_('2026-12-11'), "'2026-12-11");
});

t("l'import en lot exige un jeton ouvert et attribue les ID", () => {
  const lot = { action: 'importSocle', recettes: [
      { cle: 'a', titre: 'Import A', age: 6, lien: 'https://ex/a/' },
      { cle: 'b', titre: 'Import B', age: 6, lien: 'https://ex/b/' }],
    ingredients: [{ cle: 'a', quantite: 10, unite: 'g', ingredient: 'carotte', rayon: 'Légumes et herbes' },
      { cle: 'b', quantite: 1, unite: '', ingredient: '=1+1', rayon: '' }] };
  assert.strictEqual(s.appel({ ...lot, jeton: 'X' }).ok, false);
  s.ouvrirImport();
  const jeton = s._log[s._log.length - 1].split(': ')[1];
  assert.strictEqual(s.appel({ ...lot, jeton: 'X' }).ok, false);
  const avant = s.sheets['Recettes'].length;
  const r = s.appel({ ...lot, jeton });
  assert.ok(r.ok, r.erreur); assert.strictEqual(r.ajoutees, 2); assert.strictEqual(r.ingredients, 2);
  assert.strictEqual(s.sheets['Recettes'].length, avant + 2);
  assert.ok(/^R\d{3,}$/.test(r.ids.a) && r.ids.a !== r.ids.b);
  assert.ok(s.sheets['Ingrédients'].some(x => x[0] === r.ids.b && x[3] === '=1+1'));
  const r2 = s.appel({ ...lot, jeton });
  assert.strictEqual(r2.ajoutees, 0); assert.strictEqual(r2.ignorees.length, 2);
  s.fermerImport();
  assert.strictEqual(s.appel({ ...lot, jeton }).ok, false);
});
t('les ID dépassent 999 sans se tronquer', () => {
  s.sheets['Recettes'].push(['R999', 'socle', 'Dernière']);
  assert.strictEqual(s.nouvelId_('Recettes', 'R'), 'R1000');
});

t('étiquettes lues dans les classes de l\'article', () => {
  const html = '<html><body class="x"><article id="post-1" class="post-14417 recettes type-recettes status-publish type-recettes-de-famille moment-midi moment-dessert saison-hiver regime-avec-viande regime-sans-oeuf">';
  assert.strictEqual(s.etiquettesDe_(html), 'type-recettes-de-famille moment-midi moment-dessert regime-avec-viande regime-sans-oeuf');
  assert.strictEqual(s.etiquettesDe_('<p>rien</p>'), '');
});
console.log(`\n${ok} tests réussis`);
