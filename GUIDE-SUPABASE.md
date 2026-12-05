# Papote + Supabase : mise en route

Compte environ 20 minutes. Les noms des menus Supabase et Google peuvent varier un peu.

## 1. Créer le projet Supabase

1. Va sur **supabase.com** et connecte-toi (avec GitHub ou un e-mail).
2. Clique **New project** :
   - Nom : `Papote`
   - Mot de passe de la base : clique **Generate** et garde-le de côté
   - Région : **West EU (Paris)**
3. Attends 1 à 2 minutes que le projet soit prêt.

## 2. Créer la base de données

1. Dans le menu de gauche : **SQL Editor** → **New query**.
2. Ouvre le fichier `supabase/schema.sql` (dans le dossier Papote), copie **tout** son contenu et colle-le.
3. Clique **Run**. Tu dois voir « Success ».

## 3. Relier Papote à ton projet

1. Dans Supabase : **Project Settings** → **API Keys** (ou le bouton **Connect** en haut).
2. Copie l’**URL du projet** (`https://xxxx.supabase.co`) et la clé **publishable** (ou **anon**).
3. Ouvre `src/renderer/config.ts` et colle-les à la place de `https://TON-PROJET.supabase.co` et `COLLE-ICI-TA-CLE-PUBLISHABLE`.

⚠️ Ne colle jamais la clé **secret** / **service_role** dans Papote.

## 4. Connexion par e-mail

1. **Authentication** → **Sign In / Providers** → **Email** : vérifie qu’il est activé.
2. Laisse **Confirm email** activé. C’est important : on ajoute un contact par son adresse e-mail, donc sans confirmation quelqu’un pourrait s’inscrire avec l’adresse d’un autre.
3. **Authentication** → **URL Configuration** → **Redirect URLs** → **Add URL** :
   `http://127.0.0.1:47823/callback`
4. **Mails avec un code** : Papote demande de taper un code reçu par mail, au lieu de cliquer sur un lien.
   Va dans **Authentication** → **Emails** (ou **Email Templates**) et modifie deux modèles :
   - **Confirm signup** : objet `Ton code Papote`, message :
     ```
     <h2>Bienvenue sur Papote !</h2>
     <p>Ton code de confirmation : <strong style="font-size:24px">{{ .Token }}</strong></p>
     <p>Tape-le dans Papote pour activer ton compte.</p>
     ```
   - **Reset Password** : objet `Ton code pour changer de mot de passe`, message :
     ```
     <h2>Mot de passe oublié</h2>
     <p>Ton code : <strong style="font-size:24px">{{ .Token }}</strong></p>
     <p>Tape-le dans Papote pour choisir un nouveau mot de passe. Si ce n'est pas toi, ignore ce mail.</p>
     ```
   Enregistre chaque modèle (**Save**).
5. **Envoi des mails avec Brevo : obligatoire pour tes amis.** Le service d'envoi fourni par Supabase n'écrit qu'aux membres de ton équipe Supabase (donc à toi), et seulement 2 mails par heure. Brevo est le service gratuit qui envoie le plus : 300 mails par jour, sans carte bancaire. C'est une entreprise française.

   **a. Chez Brevo**
   - Crée un compte gratuit sur **brevo.com** (offre « Free »).
   - **Expéditeur** : **Paramètres** → **Expéditeurs, domaines et IP dédiées** → **Domaines** → ajoute le domaine de l'adresse qui enverra les mails, puis copie les lignes DNS que Brevo te donne chez ton hébergeur de domaine (Shopify, OVH…). Ensuite, dans **Expéditeurs**, ajoute par exemple `no-reply@ton-domaine.fr` avec le nom `Papote`.
     Sans domaine à toi, tu peux valider une simple adresse (ta Gmail par exemple), mais les mails risquent d'arriver dans les spams.
   - **Clé SMTP** : **Paramètres** → **SMTP & API** → onglet **SMTP** → **Générer une clé SMTP**. Copie-la tout de suite (elle ne s'affiche qu'une fois), ainsi que l'**identifiant** (« Login ») affiché sur la même page.
     ⚠️ Il faut une **clé SMTP**, pas une « clé API ».

   **b. Chez Supabase** : **Authentication** → **Emails** → **SMTP Settings** → active **Enable custom SMTP**, puis remplis :

   | Champ | Valeur |
   |---|---|
   | Sender email | ton expéditeur validé, ex. `no-reply@ton-domaine.fr` |
   | Sender name | `Papote` |
   | Host | `smtp-relay.brevo.com` |
   | Port | `587` |
   | Username | l'**identifiant** de la page SMTP de Brevo (pas `smtp-relay.brevo.com`) |
   | Password | la **clé SMTP** |

   Clique **Save**. Va ensuite dans **Authentication** → **Rate Limits** et monte **emails par heure** à `100`.

   **c. Test** : inscris-toi dans Papote avec une autre adresse. Le code doit arriver en moins d'une minute (regarde aussi les spams).

   La connexion avec Google, elle, n'envoie aucun mail : elle fonctionne même sans cette étape.

## 5. Connexion avec Google

Côté Google :

1. Va sur **console.cloud.google.com** et crée un projet `Papote`.
2. **APIs et services** → **Écran de consentement OAuth** : type **Externe**, nom `Papote`, ton e-mail. Enregistre.
3. **Identifiants** → **Créer des identifiants** → **ID client OAuth** :
   - Type : **Application Web**
   - **URI de redirection autorisés** : colle l’adresse indiquée dans Supabase à l’étape suivante (elle ressemble à `https://xxxx.supabase.co/auth/v1/callback`).
4. Google te donne un **ID client** et un **Code secret** : garde-les.

Côté Supabase :

5. **Authentication** → **Sign In / Providers** → **Google** : active-le, colle l’ID client et le code secret, puis **Save**. (C’est sur cette page que se trouve l’adresse « Callback URL » à donner à Google.)

Tant que l’écran de consentement Google est en mode « Test », seules les adresses ajoutées dans « Utilisateurs test » peuvent se connecter avec Google. Pour ouvrir à tout le monde, il faudra le **publier**.

## 6. Installer et lancer Papote

Dans le dossier Papote :

1. **Supprime le dossier** `src/renderer/matrix` (l’ancien moteur, il n’est plus utilisé).
2. Ouvre un terminal dans le dossier Papote et tape :

```
npm install
npm run dev
```

## 7. Tester

1. Crée un compte, par exemple avec Google.
2. Papote t’affiche ta **clé de récupération** : note-la ! Sans elle, tu ne pourras pas relire tes messages sur un autre ordinateur.
3. Crée un 2e compte (une autre adresse e-mail) sur un autre PC, ou demande à un ami.
4. Avec le bouton **＋**, ajoute l’autre par son adresse e-mail. L’autre accepte, et vous pouvez papoter.
5. Clique sur le 🔒 dans une conversation : vous devez voir le même **code de sécurité** tous les deux.

Quand tout marche : `npm run dist` crée l’installateur Windows.
