// Attribution des identifiants de messages, en mémoire du processus.
//
// Le serveur est seul à attribuer `id` et `at` :
// - `id` est un entier strictement croissant : il ordonne les messages et servira à la
//   reprise après coupure (séance 8). S'il venait du client, deux clients pourraient
//   choisir le même, ou un client pourrait « remonter le temps ».
// - `at` est l'horloge du serveur : celles des clients ne sont ni fiables ni synchronisées.
//
// Limites connues (v1) :
// - plus d'historique : la v0 conservait les derniers messages pour les rejouer
//   à la reconnexion ; la v1 n'a ni reprise ni historique à l'arrivée ;
// - le compteur repart à 1 à chaque redémarrage du processus.

export function createStore() {
  let lastId = 0;

  return {
    /** Crée un message (id et date attribués par le serveur) et le renvoie. */
    add({ author, text }) {
      return { id: ++lastId, author, text, at: new Date().toISOString() };
    },

    get lastId() {
      return lastId;
    },
  };
}
