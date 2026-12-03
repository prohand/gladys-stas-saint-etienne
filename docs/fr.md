# STAS Saint-Étienne

Les prochains passages des trams et bus de la STAS (Saint-Étienne Métropole) dans Gladys : un appareil par arrêt suivi, des déclencheurs de scène (départ imminent, retard, suppression), une action de scène « prochain départ » et un widget de tableau de bord.

Les données viennent des [données ouvertes de Saint-Étienne Métropole](https://transport.data.gouv.fr/datasets/horaires-du-reseau-stas) : les horaires théoriques du réseau (GTFS), corrigés en temps réel (GTFS-RT) quand la STAS publie des retards ou des suppressions. Pas de compte, pas de clé d'API : Gladys doit seulement avoir accès à Internet.

## Installation

1. Dans Gladys, ouvrez **Intégrations**, puis le store des intégrations externes.
2. Cherchez **STAS Saint-Étienne** et cliquez sur **Installer**.
3. Attendez que le conteneur démarre : l'intégration apparaît dans la liste.

## Configuration

Ouvrez l'onglet **Configuration** de l'intégration :

| Champ                              | Rôle                                                                                                                                                                                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Arrêts**                         | Les arrêts à suivre, séparés par des virgules, par exemple `Bellevue, Hôtel de Ville`. Les accents et les majuscules sont ignorés. Un nom suit l'arrêt **dans les deux sens** ; l'identifiant d'un point d'arrêt (par exemple `27GA41`) n'en suit **qu'un seul**. |
| **Lignes**                         | Facultatif : ne garder que ces lignes (`T1, T3, M3`). Vide = toutes les lignes.                                                                                                                                                                                   |
| **Départs listés**                 | Nombre de départs dans le texte « Prochains départs » de chaque arrêt (3 par défaut).                                                                                                                                                                             |
| **Utiliser le temps réel**         | Corrige les horaires avec les retards et suppressions publiés par la STAS. Désactivé, seuls les horaires théoriques sont utilisés.                                                                                                                                |
| **Préavis « Départ imminent »**    | Le déclencheur « Départ imminent » part ce nombre de minutes avant chaque départ (5 par défaut, 0 le désactive).                                                                                                                                                  |
| **Seuil de retard**                | Le déclencheur « Départ en retard » part pour un retard d'au moins ce nombre de minutes (5 par défaut).                                                                                                                                                           |
| **Intervalle de rafraîchissement** | Fréquence de mise à jour des arrêts, en secondes (60 par défaut, une minute minimum).                                                                                                                                                                             |

Un doute sur le nom d'un arrêt ? Le bouton **Rechercher un arrêt** donne, pour une partie de nom (`chateaucreux`), le nom exact, les lignes qui le desservent et les identifiants de ses points d'arrêt. Le bouton **Retélécharger les horaires** force le téléchargement des horaires (ils sont sinon mis à jour une fois par jour).

Enregistrez, puis ajoutez les arrêts depuis l'onglet **Découverte**. Un arrêt inconnu est signalé dans l'état de connexion de l'intégration.

## Utilisation

Chaque arrêt suivi devient un appareil **STAS <nom de l'arrêt>** avec :

- **Next departure** (prochain départ) et **Following departure** (départ suivant) : les minutes avant les deux prochains départs, utilisables dans les conditions de scène (« si le prochain tram part dans moins de 5 minutes ») ;
- **Next departure line** et **Following departure line** : leur ligne, destination et heure, par exemple `T1 → SOLAURE · 18:42` ;
- **Next departures** (prochains départs) : par exemple `3 min T1 → SOLAURE | 8 min M3 → COTONNE`.

L'heure affichée est l'heure en temps réel quand la STAS en publie une, l'heure théorique sinon. Quand plus rien ne part (fin de service, filtre de lignes), les textes affichent `—`.

## Scènes et tableaux de bord

**Déclencheurs de scène** (filtrables par arrêt et par ligne) :

- **Départ imminent** : un tram ou un bus part d'un arrêt suivi dans le préavis réglé. Variables : arrêt, ligne, destination, heure, minutes avant le départ, retard, temps réel.
- **Départ en retard** : le temps réel annonce un retard d'au moins le seuil réglé.
- **Départ supprimé** : le temps réel annonce la suppression d'un prochain départ.

Chaque déclencheur part **une seule fois par départ**.

**Actions de scène** :

- **Obtenir le prochain départ** : d'un arrêt, éventuellement de certaines lignes ou vers une destination. Résultats : départ trouvé, arrêt, ligne, destination, heure, minutes, retard, temps réel — par exemple pour un message « Le prochain T1 part dans {{minutes}} min ».
- **Rafraîchir les départs** : met à jour tout de suite tous les arrêts.

**Widget** « Départs STAS » : le tableau des départs d'un arrêt (au choix, sinon le premier suivi) avec les trois prochains passages en minutes, les suivants avec leur heure, les retards et suppressions, la source des horaires et un bouton **Rafraîchir**.

## Aide

Une question ou un problème ? Posez-la sur le [forum de la communauté Gladys](https://community.gladysassistant.com) ou ouvrez une issue sur le [dépôt GitHub](https://github.com/prohand/gladys-stas-saint-etienne/issues).
