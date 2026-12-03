import test from 'node:test';
import assert from 'node:assert/strict';
import {CATEGORIES,getCategory} from '../packages/core/catalog.mjs';

test('catalog lookup returns the matching category and safely handles unknown identifiers',()=>{
 for(const category of CATEGORIES)assert.equal(getCategory(category.id),category);
 assert.equal(getCategory('not-a-category'),null);
 assert.equal(getCategory(''),null);
 assert.equal(getCategory(null),null);
});
