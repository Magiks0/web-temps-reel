// Tests unitaires de la validation, sans serveur : `npm test`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CLOSE, ERROR, LIMITS, parseEnvelope, validatePayload } from '../src/protocol.js';

const env = (obj) => JSON.stringify(obj);

describe('parseEnvelope', () => {
  it('accepte une enveloppe valide et conserve ref', () => {
    const r = parseEnvelope(env({ v: 1, type: 'hello', ref: 'c-1', payload: { name: 'a' } }));
    assert.equal(r.ok, true);
    assert.equal(r.type, 'hello');
    assert.equal(r.ref, 'c-1');
  });

  it('refuse un texte qui n’est pas du JSON', () => {
    assert.equal(parseEnvelope('bonjour').error.code, ERROR.INVALID_JSON);
  });

  for (const value of ['[1,2,3]', 'null', '42', '"texte"']) {
    it(`refuse un JSON qui n’est pas un objet : ${value}`, () => {
      assert.equal(parseEnvelope(value).error.code, ERROR.INVALID_ENVELOPE);
    });
  }

  it('refuse un v absent ou non entier', () => {
    assert.equal(parseEnvelope(env({ type: 'hello', payload: {} })).error.code, ERROR.INVALID_ENVELOPE);
    assert.equal(parseEnvelope(env({ v: '1', type: 'hello', payload: {} })).error.code, ERROR.INVALID_ENVELOPE);
  });

  it('refuse une version inconnue et demande la fermeture 4001', () => {
    const r = parseEnvelope(env({ v: 2, type: 'hello', payload: {} }));
    assert.equal(r.error.code, ERROR.UNSUPPORTED_VERSION);
    assert.equal(r.close, CLOSE.UNSUPPORTED_VERSION);
  });

  it('refuse un type inconnu ou réservé au serveur', () => {
    assert.equal(parseEnvelope(env({ v: 1, type: 'message.delete', payload: {} })).error.code, ERROR.UNKNOWN_TYPE);
    assert.equal(parseEnvelope(env({ v: 1, type: 'welcome', payload: {} })).error.code, ERROR.UNKNOWN_TYPE);
  });

  it('refuse un payload absent, null ou tableau', () => {
    for (const payload of [undefined, null, []]) {
      assert.equal(parseEnvelope(env({ v: 1, type: 'hello', payload })).error.code, ERROR.INVALID_ENVELOPE);
    }
  });

  it('renvoie le ref avec l’erreur, ignore un ref invalide', () => {
    assert.equal(parseEnvelope(env({ v: 1, type: 'x', ref: 'r', payload: {} })).error.ref, 'r');
    assert.equal(parseEnvelope(env({ v: 1, type: 'x', ref: 42, payload: {} })).error.ref, undefined);
  });
});

describe('validatePayload', () => {
  it('normalise le nom et ignore les champs inconnus', () => {
    const r = validatePayload('hello', { name: '  alice ', admin: true });
    assert.deepEqual(r, { ok: true, value: { name: 'alice' } });
  });

  it('refuse un nom vide, trop long, non chaîne ou avec caractère de contrôle', () => {
    for (const name of ['', '   ', 'a'.repeat(LIMITS.maxNameLength + 1), 42, 'a\nb']) {
      assert.equal(validatePayload('hello', { name }).error.code, ERROR.INVALID_PAYLOAD);
    }
  });

  it('accepte un texte de 2000 caractères, refuse 2001', () => {
    assert.equal(validatePayload('message.send', { text: 'a'.repeat(2000) }).ok, true);
    assert.equal(validatePayload('message.send', { text: 'a'.repeat(2001) }).ok, false);
  });

  it('ignore author, id et at forgés par le client', () => {
    const r = validatePayload('message.send', { text: 'x', author: 'bob', id: 999, at: 'hier' });
    assert.deepEqual(r.value, { text: 'x' });
  });

  it('refuse un texte vide ou non chaîne', () => {
    for (const text of ['', '  ', 42, null, undefined]) {
      assert.equal(validatePayload('message.send', { text }).ok, false);
    }
  });
});
