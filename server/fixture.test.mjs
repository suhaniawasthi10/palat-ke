import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validate} from './milestone.mjs';
test('shared example round trips through actual span and split validation',()=>{
 const job=JSON.parse(readFileSync(new URL('../shared/fixture.json',import.meta.url),'utf8'));
 assert.equal(job.state,'ready');
 const {takes,proposal,captions,version}=job.result;
 assert.equal(version,1);
 const split={},links=proposal.links.map(l=>({me:l.me.ids,parent:l.parent.ids}));
 for(const s of ['me','parent']){
   const cut=proposal.split[s];
   split[s]={last:cut.lastShared.id,next:cut.firstAfter.id};
   for(const c of captions[s]){
     assert.ok(c.en&&c.start>=0&&c.end>c.start&&c.end<=takes[s].duration);
     assert.ok(c.end<=cut.stopSeconds||c.start>=cut.resumeSeconds);
   }
 }
 assert.deepEqual(validate(takes,{split,links}),proposal);
});
