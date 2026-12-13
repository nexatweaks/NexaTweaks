/*
  camyw-fixe.js : commandes SUPPLEMENTAIRES pour les tweaks "PC fixe". Charge par main.js :
      const FX = require('./camyw-fixe'); for (const k in FX) if (!TWMAP[k]) TWMAP[k] = FX[k];
  Chaque entree : "Nom exact du tweak dans l'interface": [ commandePowerShellPourAppliquer, commandePowerShellPourAnnuler ]
  (une commande deja definie dans main.js n'est jamais remplacee).

  ETAT DES LIEUX (verifie sur le code de index.html et de main.js) :
  - Toute la categorie "Desktop PC" de l'interface a DEJA ses commandes dans main.js : rien ne manque la.
  - 35 lignes de l'interface n'ont pas de commande Windows. Elles sont donc masquees automatiquement (l'interface cache toute ligne
    non connue de main.js). Elles se repartissent ainsi :
      * 22 lignes sont propres a macOS / Linux (Spotlight, Trash, Apple silicon, swappiness, zram, I/O scheduler, Randomize Wi-Fi MAC...) :
        aucun equivalent Windows, elles ne s'affichent jamais sur ton appli Windows.
      * 13 lignes concernent Windows mais dependent des outils du constructeur du GPU / du PC (pas de reglage Windows documente) :
        Retrac shader cache boost, V-Sync, Low-latency mode, Larger shader cache (NVIDIA et AMD), Threaded optimization,
        Radeon Anti-Lag, Radeon Boost, Disable panel self-refresh (Intel), Limit charge to 80%, Pause sync on battery,
        Camera and mic access ("Ask every time" n'existe pas sous Windows : seulement Autoriser / Refuser), VPN.
        Ecrire ici des cles de registre ou des ID de profil pilote devines modifierait ton PC sans que je puisse les verifier :
        je ne les ai donc PAS inventes. Pour en ajouter une, mets-la dans EXTRA ci-dessous, avec une commande d'annulation exacte.
*/
const EXTRA = {
  // "Nom du tweak": ['commande pour appliquer', 'commande pour annuler'],
};
module.exports = EXTRA;
