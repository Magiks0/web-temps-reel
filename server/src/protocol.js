// Protocole de messages WebSocket, version 1 — voir docs/protocole-messages.md.
//
// Module PUR : aucune entrée/sortie, aucune dépendance à `ws`. Il se teste sans serveur
// (server/test/protocol.test.js).

export const PROTOCOL_VERSION = 1;

export const LIMITS = Object.freeze({
  maxTextLength: 2000,
  maxNameLength: 32,
  maxRefLength: 64,
  maxFrameBytes: 16_384,
});

export const CLOSE = Object.freeze({
  NORMAL: 1000,
  GOING_AWAY: 1001,
  UNSUPPORTED_DATA: 1003,
  MESSAGE_TOO_BIG: 1009,
  INTERNAL_ERROR: 1011,
  UNSUPPORTED_VERSION: 4001,
  HELLO_TIMEOUT: 4002,
});

export const ERROR = Object.freeze({
  INVALID_JSON: 'INVALID_JSON',
  INVALID_ENVELOPE: 'INVALID_ENVELOPE',
  UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',
  UNKNOWN_TYPE: 'UNKNOWN_TYPE',
  NOT_IDENTIFIED: 'NOT_IDENTIFIED',
  ALREADY_IDENTIFIED: 'ALREADY_IDENTIFIED',
  INVALID_PAYLOAD: 'INVALID_PAYLOAD',
});

/** Types que le client a le droit d'envoyer. */
export const CLIENT_TYPES = Object.freeze(['hello', 'message.send']);

// Caractères de contrôle C0 et DEL, interdits dans un nom.
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

/** Construit un message à envoyer (enveloppe commune). */
export function envelope(type, payload = {}, ref) {
  const msg = { v: PROTOCOL_VERSION, type, payload };
  if (ref !== undefined) msg.ref = ref;
  return msg;
}

/** Construit un message `error`. */
export function errorMessage(code, message, ref) {
  const payload = { code, message };
  if (ref !== undefined) payload.ref = ref;
  return envelope('error', payload);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validRef(value) {
  return typeof value === 'string' && value.length >= 1 && value.length <= LIMITS.maxRefLength
    ? value
    : undefined;
}

function fail(code, message, ref, close) {
  return { ok: false, error: { code, message, ref }, close };
}

/**
 * Étapes 3 à 9 de la validation (§6) : JSON, objet, version, type, ref, payload.
 * Les étapes 1 (taille) et 2 (binaire) sont faites par la couche réseau.
 *
 * @param {string} text contenu d'une trame texte
 * @returns {{ ok: true, type: string, ref?: string, payload: object }
 *         | { ok: false, error: { code: string, message: string, ref?: string }, close?: number }}
 */
export function parseEnvelope(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return fail(ERROR.INVALID_JSON, "Le message n'est pas du JSON valide.");
  }

  if (!isPlainObject(data)) {
    return fail(ERROR.INVALID_ENVELOPE, 'Le message doit être un objet JSON.');
  }

  // Le ref est extrait dès que l'on a un objet, pour être renvoyé avec toute erreur.
  const ref = validRef(data.ref);

  if (!Number.isInteger(data.v)) {
    return fail(ERROR.INVALID_ENVELOPE, 'Le champ v (entier) est obligatoire.', ref);
  }
  if (data.v !== PROTOCOL_VERSION) {
    return fail(
      ERROR.UNSUPPORTED_VERSION,
      `Version du protocole non prise en charge : ${data.v} (attendue : ${PROTOCOL_VERSION}).`,
      ref,
      CLOSE.UNSUPPORTED_VERSION,
    );
  }
  if (typeof data.type !== 'string') {
    return fail(ERROR.INVALID_ENVELOPE, 'Le champ type (chaîne) est obligatoire.', ref);
  }
  if (!CLIENT_TYPES.includes(data.type)) {
    return fail(ERROR.UNKNOWN_TYPE, `Type de message inconnu : ${data.type}.`.slice(0, 200), ref);
  }
  if (!isPlainObject(data.payload)) {
    return fail(ERROR.INVALID_ENVELOPE, 'Le champ payload (objet) est obligatoire.', ref);
  }

  return { ok: true, type: data.type, ref, payload: data.payload };
}

/**
 * Étape 11 : contraintes des champs. Renvoie une copie NORMALISÉE de la charge utile,
 * réduite aux champs connus : les champs inconnus (ex. `author`, `id` forgés) disparaissent.
 */
export function validatePayload(type, payload) {
  switch (type) {
    case 'hello': {
      const name = typeof payload.name === 'string' ? payload.name.trim() : null;
      if (name === null || name.length < 1 || name.length > LIMITS.maxNameLength) {
        return invalid(`Le champ name doit contenir 1 à ${LIMITS.maxNameLength} caractères.`);
      }
      if (CONTROL_CHARS.test(name)) {
        return invalid('Le champ name contient un caractère interdit.');
      }
      return { ok: true, value: { name } };
    }
    case 'message.send': {
      const text = typeof payload.text === 'string' ? payload.text.trim() : null;
      if (text === null || text.length < 1 || text.length > LIMITS.maxTextLength) {
        return invalid(`Le champ text doit contenir 1 à ${LIMITS.maxTextLength} caractères.`);
      }
      return { ok: true, value: { text } };
    }
    default:
      return invalid(`Type sans schéma : ${type}.`);
  }
}

function invalid(message) {
  return { ok: false, error: { code: ERROR.INVALID_PAYLOAD, message } };
}
