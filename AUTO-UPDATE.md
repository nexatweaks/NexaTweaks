# Mises à jour automatiques Nexa Tweaks

## Publication d'une nouvelle version

1. Modifiez `version` dans `package.json` (ex. `4.3.2` vers `4.3.3`).
2. Mettez à jour le numéro de version à la racine de `package-lock.json` et dans `packages[""].version` (ou exécutez `npm install --package-lock-only`).
3. Commitez et poussez les changements sur GitHub.
4. Créez et poussez un tag correspondant à la version : `git tag v4.3.3` puis `git push origin v4.3.3`.
5. GitHub Actions construit l'installateur Windows et publie les fichiers nécessaires dans GitHub Releases, dont `latest.yml` et le fichier `.blockmap`.

Le dépôt doit être `nexatweaks/NexaTweaks` et les Releases doivent être publiques pour que les installations clientes puissent télécharger les mises à jour sans jeton privé. Dans GitHub, vérifiez que Actions est activé et que le workflow a la permission d'écrire dans les Releases.

## Comportement côté application

L'application vérifie les Releases au démarrage, télécharge automatiquement une version plus récente, puis ferme et relance Nexa Tweaks pour installer la mise à jour en mode silencieux. L'installation peut néanmoins être soumise aux règles de contrôle de compte utilisateur (UAC) de Windows, notamment parce que l'installateur est configuré pour une installation par machine.

La version déjà distribuée avant cette modification (4.3.1) conserve son ancien comportement : elle ne peut pas acquérir rétroactivement le nouveau code. Il faudra donc installer une première fois la version 4.3.2 via le bouton de mise à jour existant (ou publier l'installateur 4.3.2 et l'installer manuellement). Les versions suivantes pourront ensuite s'installer automatiquement.
