# Star Trail Planner France

Préparer une photo circumpolaire (filés d'étoiles autour de l'étoile polaire) en ville ou en
montagne : trouver les nuits favorables, puis voir depuis un point précis de la rue ce que
cadrera l'appareil.

Application pour **Windows**, **Linux** et **Android**, en français, **pour la France métropolitaine**
(Corse comprise) : elle s'appuie sur les données de l'IGN (carte, adresses, LiDAR HD, relief).
Anciennement « Star Trail Planner » et « Circumpolaire ».

![Carte, lieu de calcul et calendrier lunaire avec la météo, à Strasbourg](docs/carte.webp)

![Vue 3D rue Mercière à Strasbourg : filés d'étoiles autour de la Polaire, au-dessus de la cathédrale (bâtiments HD)](docs/vue-3d-strasbourg.webp)

![Vue 3D en montagne près de La Garde : filés d'étoiles au-dessus du relief lointain](docs/vue-3d-montagne.webp)

## Téléchargement

Les versions publiées sont sur la page [Releases](https://github.com/ErwandeG/star-trail-planner-france/releases) :

- **Windows 10 ou 11 (64 bits)** : installateur (`-installation.exe`, réglages conservés d'une version
  à l'autre) ou version portable (`-portable.exe`). L'application n'est pas signée : à la première
  ouverture, SmartScreen demande « Informations complémentaires », puis « Exécuter quand même ».
- **Android 7.0 ou plus récent** : `-android.apk`, à installer hors Play Store. Il est signé avec
  toujours la même clé ; les empreintes de l'APK et du certificat sont en bas des notes de chaque version.
- **Linux (64 bits)** : `.deb` pour Ubuntu et Debian, `.AppImage` pour toutes distributions.

## Ce que fait l'application

- **Carte et lieu** : fond Plan IGN, recherche d'adresse, pollution lumineuse en surimpression ;
  sur téléphone, « Je suis ici » par le GPS.
- **Mes spots** : lieux favoris avec un nom et une note (accès, stationnement…), en étoiles sur la
  carte ; depuis la vue 3D, le point de vue exact (visée, focale, cadrage, pose, hauteur de l'œil) pour
  le retrouver tel quel. « Télécharger les volumes 3D » garde en cache la carte, les bâtiments et le
  relief d'un spot avec le décor choisi (rayon, arbres, bâtiments HD, relief lointain), pour la vue 3D
  sans réseau ; « Vider » le cache les garde, un lien à part les supprime.
- **Calendrier et météo** : les nuits à venir, avec la phase et les horaires de la Lune, la fenêtre
  de nuit noire et la couverture nuageuse prévue.
- **Vue 3D à hauteur d'homme** : le ciel du lieu et de l'heure choisis, avec les filés de la pose,
  la Lune et le cadre exact de la photo selon la focale, le capteur et le cadrage.
  - Bâtiments, arbres et relief proches tirés du LiDAR HD de l'IGN, jusqu'à 500 m.
  - Relief lointain jusqu'à 200 km, estompé, avec la rotondité de la Terre et la réfraction.
  - Nombre d'étoiles visibles sur la photo selon la pollution lumineuse et le post-traitement.
  - Déplacement à pied (clavier, ou deux doigts sur téléphone), export de l'image avec ses réglages.
- **Sur le terrain** : préparation d'un lieu (carte, volumes, relief, météo) pour l'utiliser sans réseau.
- **Sur téléphone** : visée en tenant le téléphone devant soi, mode nuit rouge, écran toujours allumé.

## Développement

Il faut [Node.js](https://nodejs.org/) 24. Pour Android, il faut aussi Android Studio (SDK et JDK).

| Commande | Effet |
| --- | --- |
| `npm install` | Installe les dépendances et télécharge Electron |
| `npm run dev` | Lance l'application de bureau en développement (rechargement automatique) |
| `npm start` | Construit puis lance l'application de bureau |
| `npm test` | Tests automatiques (Vitest) |
| `npm run typecheck` | Vérification des types TypeScript |
| `npm run dist` | Exécutables Windows dans `dist/` : installateur et version portable |
| `npm run dist:linux` | Versions Linux (AppImage et .deb), à lancer sous Linux |
| `npm run android:debug` | APK Android de test |
| `npm run android:apk` | APK Android signé dans `dist/`, avec la clé décrite par `keystore.properties` (modèle : `keystore.properties.example`) |

À chaque version publiée sur GitHub, GitHub Actions compile les versions Linux et l'APK Android
(signé, certificat vérifié) et les ajoute à la release. La clé de signature et ses mots de passe
ne sont jamais dans le dépôt : `keystore.properties`, `signing/` et les fichiers `.jks` sont ignorés
par git, et la compilation en ligne les lit dans les secrets du dépôt.

L'application Android est la même application web, embarquée par [Capacitor](https://capacitorjs.com/)
(dossier `android/`). Elle se compile avec Gradle 9.5.1, fourni par le wrapper du dossier `android/`.

## Organisation

```
src/main/                 processus principal Electron (fenêtre, en-têtes CORS des maquettes HD de
                          Montpellier et de Brest)
src/renderer/index.html   page de l'application
src/renderer/src/
  main.ts                 assemblage : carte, recherche, calendrier, vue 3D, onglets du téléphone
  platform/               différences entre bureau et Android (export d'image, GPS, retour, écran allumé)
  domain/                 logique pure, testée sans interface
  domain/astro/           fenêtre de nuit, Lune, phases, ciel (astronomy-engine)
  domain/geo/             Lambert 93, emprises de bâtiments, repère local
  domain/scene3d/         scène 3D : sol et arbres, bâtiments, maquette HD, niveau de détail,
                          éclairage du terrain (shading), relief lointain (horizon), marche
  services/               accès externes (IGN, Open-Meteo, maquettes HD des villes et leur aiguillage
                          hdCities), cache disque, préparation hors ligne
  data/                   catalogue d'étoiles, atlas de pollution lumineuse, parties de la maquette
                          de Clermont-Ferrand
  ui/                     carte, recherche, calendrier, panneau latéral
  ui/mobile/              mise en page du téléphone (onglets, tiroir des réglages)
  ui/sky/                 vue du ciel (three.js), gestes, visée au téléphone, déplacement
android/                  projet Android (Capacitor)
scripts/                  catalogue d'étoiles, logo, compilation Android, capture de la carte
docs/                     captures d'écran du README
```

## Catalogue d'étoiles

`src/renderer/src/data/stars.json` contient les 15 000 étoiles les plus brillantes, extraites de la
[base HYG v4.1](https://github.com/astronexus/HYG-Database) (licence CC BY-SA 4.0). Pour le régénérer :

```
node scripts/build-stars.mjs <chemin vers hygdata_v41.csv>
```

Le logo (`build/icon.png` et l'avant-plan de l'icône Android) se régénère avec
`npx electron scripts/make-icon.cjs`.

## Licence

Copyright © 2026 ErwandeG.

Code sous licence [GNU Affero General Public License v3.0](LICENSE) ou toute version ultérieure
(AGPL-3.0-or-later) : vous pouvez l'utiliser, le modifier et le redistribuer, à condition que toute
version modifiée reste sous cette licence, avec son code source, y compris quand elle est proposée
à distance par le réseau. Les versions jusqu'à la 0.7.2 ont été publiées sous licence MIT.

Données tierces, sous leur propre licence :

- catalogue d'étoiles `src/renderer/src/data/stars.json` : base HYG v4.1, licence CC BY-SA 4.0 ;
- fond de carte, adresses, LiDAR HD, BD TOPO et MNT RGE ALTI : IGN, chargés en ligne depuis la
  Géoplateforme (licence Etalab 2.0) ;
- prévisions météo : [Open-Meteo](https://open-meteo.com/) (licence CC BY 4.0) ;
- pollution lumineuse : [atlas de David Lorenz](https://djlorenz.github.io/astronomy/lp/) (2025,
  d'après les données satellite VIIRS), réduit à la France (`src/renderer/src/data/lightpollution-fr*.png`) ;
  l'image de la carte est découpée au contour des régions de France métropolitaine (ADMIN EXPRESS de
  l'IGN, licence Etalab 2.0) ;
  aucune licence n'est indiquée sur le site de l'auteur, son accord est à obtenir avant toute diffusion large ;
- bâtiments HD (en cours), seule la géométrie est lue, jamais les textures :
  - Strasbourg : [maquette 3D 2022 de l'Eurométropole de Strasbourg](https://data.strasbourg.eu/explore/dataset/odata3d_maquette_2022/),
    licence Etalab 2.0 ; LoD2 (OBJ), par lecture partielle des archives (`services/strasbourgService.ts`) ;
  - Lille : [maquette 3D 2020 de la Métropole européenne de Lille](https://www.data.gouv.fr/datasets/maquette-3d-2020-mel-1),
    Licence Ouverte 2.0 ; maillage 3D Tiles (`services/meshService.ts`) ;
  - Clermont-Ferrand : [maquette 3D 2024 du CRAIG](https://www.data.gouv.fr/datasets/maquette-3d-batiments-clermont-ferrand-2024),
    Licence Ouverte 2.0 ; LoD2.2 en 3D Tiles, sur une partie de la métropole (`services/clermontService.ts`) ;
  - Brest, sur ordinateur seulement : [maquette 3D de Brest métropole](https://www.data.gouv.fr/datasets/3d-decoupage-du-territoire-en-dalles-de-819-20m),
    Licence Ouverte 2.0 ; LoD2 (OBJ), par lecture partielle des dalles (`services/brestService.ts`) ;
  - Montpellier, sur ordinateur seulement : [bâtiments 3D 2020 de Montpellier Méditerranée Métropole](https://data.montpellier3m.fr/dataset/batiments-3d-de-la-ville-et-metropole-de-montpellier),
    licence ODbL ; CityGML LoD2.2, par lecture partielle de l'archive (`services/montpellierService.ts`).
