# Papote

Messagerie instantanée façon années 2000 (contacts, statuts, wizz, émoticônes, GIF), chiffrée de bout en bout.

- **Web / téléphone** : https://julienpersoncontact-ship-it.github.io/Papote/ (publié automatiquement par GitHub Pages à chaque envoi sur `main`)
- **Windows** : installateur dans [Releases](../../releases), mises à jour automatiques

## Développement

```
npm install
npm run dev        # appli Windows
npm run dev:web    # version web
npm test
```

## Publier une version Windows

1. Augmenter `version` dans `package.json`.
2. Onglet **Actions** → **Version Windows** → **Run workflow** (ou envoyer une étiquette `vX.Y.Z`).

Base de données : Supabase (`supabase/schema.sql` + migrations). Voir `GUIDE-SUPABASE.md`.
