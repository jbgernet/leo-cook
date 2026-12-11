# Leo Cook

Webapp familiale de cuisine pour bébé (diversification alimentaire, de 4-6 mois à 3 ans), selon les recommandations françaises.

- **App** : https://jbgernet.github.io/leo-cook/ (GitHub Pages, ce dépôt public)
- **Serveur** : Google Apps Script (`apps-script/Code.gs`), déployé en application web
- **Données** : Google Sheet privé « Leo Cook — données ». Aucune donnée ni aucun code de foyer dans ce dépôt.

## Mettre à jour

1. Modifier les fichiers, puis augmenter le numéro de version `?v=N` dans `index.html` et `CACHE` dans `sw.js`.
2. Serveur : coller `apps-script/Code.gs` dans l'éditeur Apps Script, puis **Déployer → Gérer les déploiements → ✏️ → Nouvelle version** (l'adresse reste la même).

## Tests

```
node tests/serveur.test.js        # serveur (Code.gs avec des bouchons)
python3 tests/app_test.py         # app dans Chrome (Playwright), serveur de test local
```

Les informations de santé viennent uniquement des sources indiquées dans le Sheet ; l'app ne les modifie pas.
