import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalize,validate,transcribe,align} from './milestone.mjs';
const fake=(language)=>({language_code:language,timestamps:null,words:[0,1,2,3,4,5,6].map(i=>({text:'test token '+i+'.',start:i===2?null:i,end:i===3?null:i+.5}))});
const takes={me:normalize(fake('hi-IN'),8),parent:normalize(fake('en-IN'),8)};
const proposal={split:{me:{last:5,next:6},parent:{last:4,next:5}},links:[{me:[0,0],parent:[1,1]},{me:[1,1],parent:[0,0]}]};
test('null start and null end preserve words and never become boundaries',()=>{
 const words=takes.me.words;
 assert.equal(words[2].start,null);assert.equal(words[3].end,null);assert.equal(words[2].text,'test token 2.');
 for(const last of [2,3,-1,7,6]){
   assert.equal(validate(takes,{...proposal,split:{...proposal.split,me:{last,next:6}}}).split.me,null);
 }
 assert.throws(()=>normalize({timestamps:{}},10));
});
test('match order may reverse, invalid links fail closed',()=>{
 let p=validate(takes,{...proposal,links:[...proposal.links,{me:[0,0],parent:[0,1]},{me:[3,3],parent:[0,0]},{me:[4,4],parent:[5,5]}]});
 assert.equal(p.links.length,2);assert.equal(p.links[0].me.start,0);assert.equal(p.links[0].parent.start,1);assert.equal(p.warnings.length,3);
 assert.equal(p.split.parent.resumeSeconds,5);
 assert.equal(validate(takes,{}).links.length,0);
});
test('offline API contract, out-of-order results and correct side mapping',async()=>{
 process.env.SARVAM_API_KEY='offline-only';
 const saved=globalThis.fetch;
 const files=['me.wav','parent.wav'];
 const links=arr=>Object.fromEntries(arr.map(n=>[n,{file_url:'https://storage.example/'+n}]));
 let status=0;
 globalThis.fetch=async(url,opts)=>{
  const {hostname,pathname:path}=new URL(url);
  const reply=obj=>new Response(JSON.stringify(obj));
  if(hostname==='storage.example'){
   assert.ok(!opts.headers?.['api-subscription-key']);
   if(opts.method==='PUT'){assert.equal(opts.headers['x-ms-blob-type'],'BlockBlob');return reply({})}
   return reply(fake(path==='/7.json'?'hi-IN':'en-IN'));
  }
  assert.equal(hostname,'api.sarvam.ai');
  assert.equal(opts.headers['api-subscription-key'],'offline-only');
  const data=opts.body?JSON.parse(opts.body):null;
  if(path.endsWith('/job/v1')){
   assert.deepEqual(data.job_parameters,{model:'saaras:v4',language_code:'unknown',mode:'transcribe',timestamp_granularity:'word'});
   return reply({job_id:'sample'});
  }
  if(path.endsWith('/upload-files')){assert.deepEqual(data.files,files);return reply({storage_container_type:'Azure_V1',upload_urls:links(files)})}
  if(path.endsWith('/start'))return reply({job_state:'Running'});
  if(path.endsWith('/status'))return reply({job_state:status++?'Completed':'Running',job_details:[1,0].map(i=>({state:'Success',inputs:[{file_name:files[i]}],outputs:[{file_name:i?'8.json':'7.json'}]}))});
  if(path.endsWith('/download-files')){assert.deepEqual(data.files,['7.json','8.json']);return reply({download_urls:links(data.files)})}
  if(path==='/v2/chat/completions'){assert.equal(data.model,'sarvam-105b');return reply({choices:[{message:{content:JSON.stringify({A:5,B:4,pairs:[['test token 0','test token 1'],['test token 1','test token 0']]})}}]})}
  throw Error('Unexpected');
 };
 try{
  const fakeTake={audio:Buffer.from([0]),duration:8};
  const t=await transcribe({me:fakeTake,parent:fakeTake},async()=>{});
  assert.deepEqual(t,takes);assert.deepEqual(await align(t),validate(takes,proposal));
 }finally{globalThis.fetch=saved}
});
