// availableOf: remaining stock of a listing. Run: node --test __tests__/
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const babel = require('@babel/core');

const { code } = babel.transformFileSync(path.join(__dirname, '../src/utils/stock.js'), {
  babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
});
const mod = { exports: {} };
new Function('module', 'exports', code)(mod, mod.exports);
const { availableOf } = mod.exports;

test('server availableQuantity wins', () => assert.equal(availableOf({ quantity: 5, soldQuantity: 2, availableQuantity: 1 }), 1));
test('older server: quantity - soldQuantity', () => assert.equal(availableOf({ quantity: 5, soldQuantity: 2 }), 3));
test('missing soldQuantity counts as 0', () => assert.equal(availableOf({ quantity: '4' }), 4));
test('never negative', () => { assert.equal(availableOf({ quantity: 2, soldQuantity: 5 }), 0); assert.equal(availableOf({ availableQuantity: -1 }), 0); });
test('unknown stock -> null', () => { assert.equal(availableOf({}), null); assert.equal(availableOf(null), null); assert.equal(availableOf({ availableQuantity: null, quantity: null }), null); });
test('zero available', () => assert.equal(availableOf({ quantity: 3, soldQuantity: 3, availableQuantity: 0 }), 0));
