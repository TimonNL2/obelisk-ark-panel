import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base32Encode, base32Decode, codeAt, verifyCode, hashRecoveryCode, generateRecoveryCodes } from '../totp.js';

// RFC 6238 appendix B: secret "12345678901234567890", SHA1, 8 digits; we use the last 6.
const SECRET = base32Encode(Buffer.from('12345678901234567890'));

test('base32 round trip', () => {
  assert.equal(SECRET, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(base32Decode(SECRET).toString(), '12345678901234567890');
});

test('codes match the RFC 6238 test vectors', () => {
  assert.equal(codeAt(SECRET, Math.floor(59 / 30)), '287082'); // 94287082
  assert.equal(codeAt(SECRET, Math.floor(1111111109 / 30)), '081804'); // 07081804
  assert.equal(codeAt(SECRET, Math.floor(1234567890 / 30)), '005924'); // 89005924
});

test('verify allows one step of drift and refuses reuse', () => {
  const now = 1234567890 * 1000;
  const step = Math.floor(1234567890 / 30);
  assert.equal(verifyCode(SECRET, '005924', { now }), step);
  assert.equal(verifyCode(SECRET, codeAt(SECRET, step - 1), { now }), step - 1);
  assert.equal(verifyCode(SECRET, codeAt(SECRET, step - 2), { now }), null);
  assert.equal(verifyCode(SECRET, '005924', { now, lastStep: step }), null, 'same code twice');
  assert.equal(verifyCode(SECRET, 'abc', { now }), null);
});

test('recovery codes are unique and hashing ignores case/spaces', () => {
  const codes = generateRecoveryCodes();
  assert.equal(new Set(codes).size, 10);
  assert.equal(hashRecoveryCode(codes[0].toUpperCase()), hashRecoveryCode(` ${codes[0]} `));
});
