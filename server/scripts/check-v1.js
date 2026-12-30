// Vérification de la spécification docs/protocole-messages.md sur le serveur SEUL.
//
// Rejoue chaque exemple et chaque cas d'erreur (§11) avec un client `ws` et compare la
// réponse obtenue à la réponse attendue.
//
//   node scripts/check-v1.js                 → démarre un serveur de test sur un port libre
//   WS_URL=ws://localhost:3000/ws node scripts/check-v1.js   → vise un serveur déjà lancé
//                                              (les tests de délai sont alors plus longs)
import { WebSocket } from 'ws';
import { createServer } from '../src/server.js';

const HELLO_TIMEOUT_MS = 400;
const HEARTBEAT_MS = 300;

let url = process.env.WS_URL;
let server = null;
if (!url) {
  server = createServer({ helloTimeoutMs: HELLO_TIMEOUT_MS, heartbeatMs: HEARTBEAT_MS, log: () => {} });
  const { port } = await server.listen(0);
  url = `ws://localhost:${port}/ws`;
}

// --- Client de test -----------------------------------------------------------------

/** Ouvre une connexion et met en file d'attente tout ce qu'elle reçoit. */
function connect(options) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options);
    const inbox = [];
    const waiters = [];
    let closed = null;
    const closeWaiters = [];

    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      const w = waiters.shift();
      if (w) w(msg);
      else inbox.push(msg);
    });
    ws.on('close', (code) => {
      closed = code;
      closeWaiters.splice(0).forEach((fn) => fn(code));
    });
    ws.on('error', () => {});
    ws.on('open', () =>
      resolve({
        ws,
        send: (obj) => ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)),
        /** Prochain message reçu, ou erreur après `ms`. */
        next(ms = 1000) {
          if (inbox.length) return Promise.resolve(inbox.shift());
          return new Promise((res, rej) => {
            const t = setTimeout(() => rej(new Error('aucun message reçu')), ms);
            waiters.push((m) => {
              clearTimeout(t);
              res(m);
            });
          });
        },
        /** Vérifie qu'AUCUN message n'arrive pendant `ms`. */
        async silent(ms = 200) {
          await new Promise((r) => setTimeout(r, ms));
          if (inbox.length) throw new Error(`message inattendu : ${JSON.stringify(inbox[0])}`);
        },
        /** Code de fermeture, ou erreur après `ms`. */
        closed(ms = 1000) {
          if (closed !== null) return Promise.resolve(closed);
          return new Promise((res, rej) => {
            const t = setTimeout(() => rej(new Error('connexion toujours ouverte')), ms);
            closeWaiters.push((c) => {
              clearTimeout(t);
              res(c);
            });
          });
        },
        close: () => ws.close(),
      }),
    );
    ws.once('error', reject);
  });
}

async function identified(name) {
  const c = await connect();
  c.send({ v: 1, type: 'hello', payload: { name } });
  const welcome = await c.next();
  if (welcome.type !== 'welcome') throw new Error(`welcome attendu, reçu ${welcome.type}`);
  return c;
}

function expect(actual, expected, label) {
  for (const [k, v] of Object.entries(expected)) {
    if (JSON.stringify(actual?.[k]) !== JSON.stringify(v)) {
      throw new Error(`${label} : ${k} = ${JSON.stringify(actual?.[k])}, attendu ${JSON.stringify(v)}`);
    }
  }
}

const expectError = async (c, code, ref) => {
  const m = await c.next();
  expect(m, { v: 1, type: 'error' }, 'type');
  expect(m.payload, ref === undefined ? { code } : { code, ref }, 'error');
};

// --- Cas ----------------------------------------------------------------------------

const checks = [
  ['hello → welcome avec nom normalisé et limites', async () => {
    const c = await connect();
    c.send({ v: 1, type: 'hello', payload: { name: '  alice  ' } });
    const m = await c.next();
    expect(m, { v: 1, type: 'welcome' }, 'welcome');
    expect(m.payload, { name: 'alice', limits: { maxTextLength: 2000, maxFrameBytes: 16384 } }, 'payload');
    c.close();
  }],

  ['message.send → message.created diffusé à tous les identifiés, émetteur compris', async () => {
    const a = await identified('alice');
    const b = await identified('bob');
    const anon = await connect();
    a.send({ v: 1, type: 'message.send', payload: { text: ' bonjour ', author: 'mallory', id: 999 } });
    for (const c of [a, b]) {
      const m = await c.next();
      expect(m, { type: 'message.created' }, 'type');
      expect(m.payload, { author: 'alice', text: 'bonjour' }, 'payload');
      if (!Number.isInteger(m.payload.id) || m.payload.id === 999) throw new Error('id non attribué par le serveur');
      if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(m.payload.at)) throw new Error(`at invalide : ${m.payload.at}`);
    }
    await anon.silent();
    [a, b, anon].forEach((c) => c.close());
  }],

  ['ids strictement croissants', async () => {
    const a = await identified('alice');
    a.send({ v: 1, type: 'message.send', payload: { text: 'un' } });
    a.send({ v: 1, type: 'message.send', payload: { text: 'deux' } });
    const m1 = await a.next();
    const m2 = await a.next();
    if (!(m2.payload.id > m1.payload.id)) throw new Error('ids non croissants');
    a.close();
  }],

  ['#1 texte non JSON → INVALID_JSON, connexion ouverte', async () => {
    const c = await identified('a');
    c.send('bonjour');
    await expectError(c, 'INVALID_JSON');
    c.send({ v: 1, type: 'message.send', payload: { text: 'toujours là' } });
    expect(await c.next(), { type: 'message.created' }, 'après erreur');
    c.close();
  }],

  ['#2 JSON non objet → INVALID_ENVELOPE', async () => {
    const c = await connect();
    c.send('[1,2,3]');
    await expectError(c, 'INVALID_ENVELOPE');
    c.close();
  }],

  ['#3 type inconnu → UNKNOWN_TYPE', async () => {
    const c = await identified('a');
    c.send({ v: 1, type: 'message.delete', payload: {} });
    await expectError(c, 'UNKNOWN_TYPE');
    c.close();
  }],

  ['#4 message.send avant hello → NOT_IDENTIFIED', async () => {
    const c = await connect();
    c.send({ v: 1, type: 'message.send', payload: { text: 'salut' } });
    await expectError(c, 'NOT_IDENTIFIED');
    c.close();
  }],

  ['#5 texte vide → INVALID_PAYLOAD avec ref', async () => {
    const c = await identified('a');
    c.send({ v: 1, type: 'message.send', ref: 'c-2', payload: { text: '   ' } });
    await expectError(c, 'INVALID_PAYLOAD', 'c-2');
    c.close();
  }],

  ['#6 text de mauvais type → INVALID_PAYLOAD', async () => {
    const c = await identified('a');
    c.send({ v: 1, type: 'message.send', payload: { text: 42 } });
    await expectError(c, 'INVALID_PAYLOAD');
    c.close();
  }],

  ['#6b texte de 2001 caractères → INVALID_PAYLOAD', async () => {
    const c = await identified('a');
    c.send({ v: 1, type: 'message.send', payload: { text: 'a'.repeat(2001) } });
    await expectError(c, 'INVALID_PAYLOAD');
    c.close();
  }],

  ['#7 version inconnue → UNSUPPORTED_VERSION puis fermeture 4001', async () => {
    const c = await connect();
    c.send({ v: 2, type: 'hello', payload: { name: 'bob' } });
    await expectError(c, 'UNSUPPORTED_VERSION');
    expect({ code: await c.closed() }, { code: 4001 }, 'fermeture');
  }],

  ['#8 trame binaire → fermeture 1003', async () => {
    const c = await connect();
    c.ws.send(Buffer.from([1, 2, 3]), { binary: true });
    expect({ code: await c.closed() }, { code: 1003 }, 'fermeture');
  }],

  ['#9 trame de 20 000 octets → fermeture 1009', async () => {
    const c = await connect();
    c.send('x'.repeat(20_000));
    expect({ code: await c.closed() }, { code: 1009 }, 'fermeture');
  }],

  ['#10 second hello → ALREADY_IDENTIFIED, nom inchangé', async () => {
    const c = await identified('alice');
    c.send({ v: 1, type: 'hello', payload: { name: 'bob' } });
    await expectError(c, 'ALREADY_IDENTIFIED');
    c.send({ v: 1, type: 'message.send', payload: { text: 'qui suis-je ?' } });
    expect((await c.next()).payload, { author: 'alice' }, 'auteur');
    c.close();
  }],

  ['champ inconnu dans l’enveloppe ignoré', async () => {
    const c = await connect();
    c.send({ v: 1, type: 'hello', extra: true, payload: { name: 'a' } });
    expect(await c.next(), { type: 'welcome' }, 'welcome');
    c.close();
  }],

  ['pas de hello dans le délai → fermeture 4002', async () => {
    const c = await connect();
    const ms = server ? HELLO_TIMEOUT_MS * 3 : 12_000;
    expect({ code: await c.closed(ms) }, { code: 4002 }, 'fermeture');
  }],

  ['heartbeat : un client qui ignore les ping est coupé', async () => {
    // autoPong: false → le client ne répond pas aux ping, comme un client mort.
    const c = await connect({ autoPong: false });
    c.send({ v: 1, type: 'hello', payload: { name: 'zombie' } });
    await c.next();
    const ms = server ? HEARTBEAT_MS * 4 : 70_000;
    expect({ code: await c.closed(ms) }, { code: 1006 }, 'fermeture');
  }],

  ['heartbeat : un client sain n’est jamais coupé', async () => {
    const c = await identified('vivant');
    const ms = server ? HEARTBEAT_MS * 6 : 70_000;
    await new Promise((r) => setTimeout(r, ms));
    if (c.ws.readyState !== WebSocket.OPEN) throw new Error('client sain coupé');
    c.close();
  }],
];

// --- Exécution ----------------------------------------------------------------------

let failures = 0;
for (const [label, fn] of checks) {
  try {
    await fn();
    console.log(`  ok   ${label}`);
  } catch (err) {
    failures++;
    console.log(`  ÉCHEC ${label}\n       ${err.message}`);
  }
}
console.log(`\n${checks.length - failures}/${checks.length} vérifications réussies`);
if (server) await server.close();
process.exit(failures ? 1 : 0);
