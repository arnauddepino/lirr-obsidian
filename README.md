# Lirr pour Obsidian

Une fiche de lecture par livre commencé dans [Lirr](https://github.com/arnauddepino/Liseuse), créée et tenue à jour automatiquement :

- **Propriétés** : titre, auteur, couverture, ISBN, genre, thèmes, éditeur, parution, langue, série, statut, progression, dates de début et de fin.
- **Citations** : tous tes surlignages, dans l'ordre du livre, avec la note prise dans Lirr. Chaque citation a son identifiant de bloc (`^lirr-…`) : tu peux la citer ailleurs avec `[[Fiche#^lirr-…]]`.
- **À toi** : « Pourquoi je lis ce livre », « Concepts », et tes réflexions sous chaque citation. Le plugin n'y touche jamais.

Genre et thèmes viennent de la BnF (sujets Rameau, forme, classification Dewey), puis d'Open Library en dernier recours. Gratuit, sans clé.

## Règles de mise à jour

- Une fiche est créée dès qu'un livre est commencé : 1 % lu, un surlignage, ou marqué terminé.
- La fiche est retrouvée par sa propriété `lirr`, pas par son nom : renomme-la ou déplace-la librement.
- Un surlignage déjà présent n'est jamais ajouté une deuxième fois. Un nouveau surlignage s'insère à sa place, avant la citation suivante.
- Un surlignage modifié dans Lirr : seules les lignes de sa citation changent.
- Un surlignage supprimé dans Lirr : la citation disparaît si tu n'as rien écrit dessous ; sinon elle reste, marquée « Retiré de Lirr ».
- `statut` et `progression` suivent Lirr. Toutes les autres propriétés sont remplies une seule fois : corrige-les, elles ne seront pas réécrites.
- Le plugin ne fait que lire le serveur Lirr ; il n'y écrit jamais.

## Installation (sur chaque appareil)

1. Dans Obsidian : Paramètres > Modules complémentaires > Parcourir, installe et active **BRAT**.
2. Dans les réglages de BRAT : « Add beta plugin », saisis `arnauddepino/lirr-obsidian`, puis valide.
3. Active **Lirr** dans la liste des modules complémentaires.
4. Dans Lirr (l’appli) : Synchro, puis « Connecter un autre de mes appareils ». Saisis le code obtenu dans les réglages du plugin Lirr, puis **Connecter**.

Chaque appareil a sa propre clé ; elle reste sur l'appareil.

## Développement

```
npm install
npm test        # logique des fiches et lecture des notices BnF / Open Library
npm run build   # main.js
```

Pour publier une version : changer le numéro dans `manifest.json`, `package.json` et `versions.json`, puis pousser sur `main`. L'action « Publier une version » construit le plugin et crée la version GitHub que BRAT installe.
