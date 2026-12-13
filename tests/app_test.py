"""Tests de l'app dans un vrai navigateur (Playwright), avec le serveur de test Node (Code.gs + bouchons)."""
import subprocess, time, json, sys, os, urllib.request, datetime
from playwright.sync_api import sync_playwright
RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
API = 'https://script.google.com/macros/s/'
srv = subprocess.Popen(['node', os.path.join(RACINE, 'tests/serveur-local.js')], stdout=subprocess.PIPE)
srv.stdout.readline()
web = subprocess.Popen([sys.executable, '-m', 'http.server', '8080', '-d', RACINE], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
ok = 0
def t(nom, cond):
    global ok
    assert cond, nom
    ok += 1; print('ok -', nom)
def relais(route):
    req = urllib.request.Request('http://localhost:8765', data=(route.request.post_data or '').encode(), method='POST')
    route.fulfill(status=200, content_type='application/json', body=urllib.request.urlopen(req).read())
def naissance(mois):
    d = datetime.date.today(); y, m = d.year, d.month - mois
    while m <= 0: m += 12; y -= 1
    return f'{y}-{m:02d}-01'
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = b.new_page(viewport={'width': 390, 'height': 844})
        erreurs = []; pg.on('pageerror', lambda e: (erreurs.append(str(e)), print('ERREUR JS', e)))
        pg.on('dialog', lambda d: d.accept('allergie détectée') if d.type == 'prompt' else d.accept())
        pg.route(API + '**', relais)
        pg.goto('http://localhost:8080/')
        pg.fill('#code', 'FAUX'); pg.click('text=Entrer'); pg.wait_for_selector('#code')
        t('un code faux ramène à la connexion', pg.locator('#code').count() == 1)
        pg.fill('#code', 'ROTHTEST'); pg.click('text=Entrer'); pg.wait_for_selector('.card')
        t('le socle s\'affiche', pg.locator('.card').count() == 17)
        t('invitation à renseigner la date de naissance', 'date de naissance' in pg.inner_text('main'))
        # Profil
        pg.click('#tabs >> text=Profil'); pg.fill('#p_prenom', 'Léo'); pg.fill('#p_naiss', naissance(14))
        pg.click('text=Enregistrer'); pg.wait_for_selector('text=Âge : 14 mois')
        t('profil enregistré, âge calculé', True)
        pg.click('#tabs >> text=Recettes'); pg.wait_for_selector('.card')
        t('bandeau « Pour Léo, 14 mois »', 'Pour Léo, 14 mois' in pg.inner_text('header'))
        t('filtre adapté à l\'âge actif', pg.locator('text=Adaptées à 14 mois').count() == 1)
        pg.click('text=Toutes'); pg.wait_for_timeout(200); t('vue toutes', pg.locator('.card').count() == 17)
        pg.click('text=Adaptées à 14 mois'); pg.wait_for_timeout(200)
        champ = pg.locator('main input[type=search]')
        champ.click(); pg.keyboard.type('dahl len', delay=60); pg.wait_for_timeout(400)
        t('recherche : plusieurs lettres tapées sans perdre le clavier', champ.input_value() == 'dahl len' and pg.evaluate("document.activeElement.type") == 'search')
        t('recherche : résultat filtré', pg.locator('.card').count() == 1)
        champ.fill(''); pg.wait_for_timeout(300)
        pg.screenshot(path='/tmp/lc-recettes.png')
        # Dahl : portions
        pg.click('text=Dahl de lentilles'); pg.wait_for_selector('.ings')
        t('dahl 4 personnes : 300 g lentilles', '300 g lentilles corail' in pg.inner_text('.ings'))
        pg.click('.portions button >> nth=0'); pg.click('.portions button >> nth=0')
        t('dahl 2 personnes : 150 g lentilles, 2 carottes', '150 g lentilles corail' in pg.inner_text('.ings') and '2 carotte' in pg.inner_text('.ings'))
        t('nouveaux aliments listés', pg.locator('.sec .tag.vert').count() >= 3)
        pg.click('text=Ajouter aux courses'); pg.wait_for_timeout(300)
        pg.click('text=‹ Recettes')
        # Tarte : alerte sel
        pg.click('text=Tarte courgettes'); pg.wait_for_selector('.ings')
        txt = pg.inner_text('main')
        t('tarte : alerte sel, sans source autre que l\'ANSES', 'Ne pas ajouter de sel' in txt and 'Tableau de diversification' not in txt)
        t('tarte : adaptation selon l\'âge affichée', 'molaires' in txt)
        t('tarte : pas d\'alerte « pâté » sur les pâtes ou la pâte', 'Charcuterie' not in txt)
        pg.screenshot(path='/tmp/lc-tarte.png', full_page=True)
        pg.click('text=‹ Recettes')
        pg.click('text=One pot pasta'); pg.wait_for_selector('.ings'); txt = pg.inner_text('main')
        t('one pot : alerte charcuterie + exception validée', 'Charcuterie : pas avant 5 ans' in txt and 'Recette gardée par exception' in txt)
        pg.click('text=‹ Recettes')
        pg.click('text=Aubergines farcies'); pg.wait_for_selector('.ings')
        t('aubergines : prélever la part avant le sel', 'avant d\'ajouter le sel' in pg.inner_text('main'))
        pg.click('text=‹ Recettes')
        # Aliments
        pg.click('#tabs >> text=Aliments'); pg.fill('main input.field', 'carotte'); pg.click('.ali >> text=carotte')
        pg.wait_for_selector('#i_date'); pg.click('text=Marquer comme goûté'); pg.wait_for_selector('text=Mettre à jour')
        t('carotte marquée goûtée', True)
        t('fiche aliment : « Pour Léo » et pas de source PDF', 'Pour Léo' in pg.inner_text('main') and 'PDF' not in pg.inner_text('main') and 'Mention de la source' not in pg.inner_text('main'))
        pg.click('text=Ajouter à la liste « à éviter »'); pg.wait_for_selector('text=Dans votre liste « à éviter »')
        t('carotte ajoutée à la liste à éviter avec motif', 'allergie détectée' in pg.inner_text('main'))
        pg.screenshot(path='/tmp/lc-aliment.png', full_page=True)
        pg.click('text=‹ Aliments'); pg.fill('main input.field', 'miel'); pg.wait_for_timeout(200)
        t('miel à 14 mois : possible', 'possible' in pg.inner_text('.liste'))
        pg.fill('main input.field', 'charcuterie'); pg.wait_for_timeout(200)
        t('charcuterie à 14 mois : à éviter', 'à éviter à cet âge' in pg.inner_text('.liste'))
        pg.click('#tabs >> text=Recettes'); pg.click('text=Dahl de lentilles'); pg.wait_for_selector('.ings')
        t('dahl : bandeau rouge « à éviter : carotte »', 'À éviter pour votre enfant' in pg.inner_text('main') and 'carotte' in pg.inner_text('.alerte.rouge'))
        t('dahl : carotte n\'est plus un nouvel aliment', 'carotte' not in ' '.join(pg.locator('.sec .tag.vert').all_inner_texts()))
        # Courses
        pg.click('#tabs >> text=Courses'); pg.wait_for_selector('.ligne', timeout=3000)
        t('courses regroupées par rayon', 'Épicerie sèche' in pg.inner_text('main') and '150 g lentilles corail' in pg.inner_text('main'))
        pg.locator('.ligne input').first.check(); pg.wait_for_timeout(1500)
        pg.screenshot(path='/tmp/lc-courses.png', full_page=True)
        # Repères
        pg.click('#tabs >> text=Repères'); pg.wait_for_selector('details')
        txt = pg.inner_text('main')
        t('repères : tranche 1 à 2 ans par défaut', '240 à 270 mL de lait de croissance' in txt)
        pg.locator('details').evaluate_all("ds => ds.forEach(d => d.open = true)")
        txt = pg.inner_text('main')
        t('repères : ni arbitrage ni formulation retenue ni source PDF', 'Arbitrage' not in txt and 'retenue' not in txt and 'PDF' not in txt)
        pg.click('text=6 à 8 mois'); t('repères : changement de tranche', '150 g de purée' in pg.inner_text('main'))
        # Nouvelle recette + version du socle
        pg.click('#tabs >> text=Recettes'); pg.click('text=+ Ajouter une recette')
        pg.locator('input.field').nth(0).fill('Purée test'); pg.locator('input.field').nth(1).fill('6')
        pg.locator('textarea.field').nth(0).fill('200 g carotte\n1 c. à café huile de colza')
        pg.locator('textarea.field').nth(1).fill('1. Cuire.\n2. Mixer.')
        pg.click('text=Enregistrer'); pg.wait_for_selector('text=Purée test')
        t('nouvelle recette privée créée', '200 g carotte' in pg.inner_text('.ings') and 'notre' not in pg.inner_text('header'))
        pg.click('text=‹ Recettes'); pg.click('text=Écrasé de potimarron'); pg.click('text=Modifier (créer notre version)')
        pg.locator('input.field').nth(0).fill('Écrasé de potimarron (notre version)'); pg.click('text=Enregistrer')
        pg.wait_for_selector('text=Écrasé de potimarron (notre version)'); pg.click('text=‹ Recettes')
        titres = pg.locator('.card h2').all_inner_texts()
        t('la version remplace l\'original chez Roth', 'Écrasé de potimarron (notre version)' in titres and 'Écrasé de potimarron et champignons à la crème' not in titres)
        # Admin
        pg.click('#tabs >> text=Profil'); pg.click('text=Se déconnecter'); pg.wait_for_selector('#code')
        pg.fill('#code', 'ADMIN-TEST'); pg.click('text=Entrer'); pg.wait_for_selector('text=Administration'); pg.click('#tabs >> text=Recettes'); pg.wait_for_selector('.card')
        titres = pg.locator('.card h2').all_inner_texts()
        t('admin : socle d\'origine, sans les recettes de Roth', 'Écrasé de potimarron et champignons à la crème' in titres and 'Purée test' not in titres)
        pg.click('#tabs >> text=Profil'); pg.click('text=Afficher le suivi'); pg.wait_for_selector('text=Jours d\'utilisation')
        t('admin : suivi du foyer Roth', 'Roth' in pg.inner_text('#suivi'))
        t('aucune erreur JavaScript', not erreurs)
        b.close()
finally:
    srv.terminate(); web.terminate()
print(f'\n{ok} tests réussis')
