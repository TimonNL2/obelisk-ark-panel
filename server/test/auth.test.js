import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCookies } from '../auth.js';

test('parseCookies never throws on malformed percent-encoding', () => {
  assert.doesNotThrow(() => parseCookies('x=%E0%A4%A'));
  assert.deepEqual(parseCookies('x=%E0%A4%A; arkpanel_session=abc'), { x: '%E0%A4%A', arkpanel_session: 'abc' });
});

test('parseCookies decodes valid values and ignores junk', () => {
  assert.deepEqual(parseCookies('a=hello%20world; ; b; c=1=2'), { a: 'hello world', c: '1=2' });
  assert.deepEqual(parseCookies(undefined), {});
  assert.deepEqual(parseCookies(['a=1']), {});
});
