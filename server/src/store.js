// Stockage des messages en mémoire du processus.
//
// Le serveur est seul à attribuer `id` et `at` :
// - `id` est un entier strictement croissant, il ordonne les messages et sert à la reprise
//   (Last-Event-ID). S'il venait du client, deux clients pourraient choisir le même, ou un
//   client pourrait « remonter le temps ».
// - `at` est l'horloge du serveur : les horloges des clients ne sont ni fiables ni synchronisées.
//
// Limite connue : tout est perdu au redémarrage du processus (y compris le compteur, qui
// repart à 1). Voir docs/choix-technologiques.md, section v0.

const HISTORY_SIZE = Number.parseInt(process.env.HISTORY_SIZE ?? '100', 10);

export function createStore({ historySize = HISTORY_SIZE } = {}) {
  let lastId = 0;
  const history = [];

  return {
    /** Crée un message, l'ajoute à l'historique borné et le renvoie. */
    add({ author, text }) {
      const message = {
        id: ++lastId,
        author,
        text,
        at: new Date().toISOString(),
      };
      history.push(message);
      if (history.length > historySize) history.shift();
      return message;
    },

    /** Messages dont l'id est strictement supérieur à `afterId`, dans l'ordre. */
    since(afterId) {
      return history.filter((m) => m.id > afterId);
    },

    get lastId() {
      return lastId;
    },
  };
}
