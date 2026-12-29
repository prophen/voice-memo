import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { Miniflare } from 'miniflare';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
// One second of mono PCM for the worker's duration meter.
const audioFixture = Buffer.alloc(8044, 128);
audioFixture.write('RIFF');
audioFixture.writeUInt32LE(8036,4);
audioFixture.write('WAVEfmt ',8);
audioFixture.writeUInt32LE(16,16);
audioFixture.writeUInt16LE(1,20);
audioFixture.writeUInt16LE(1,22);
audioFixture.writeUInt32LE(8000,24);
audioFixture.writeUInt32LE(8000,28);
audioFixture.writeUInt16LE(1,32);
audioFixture.writeUInt16LE(8,34);
audioFixture.write('data',36);
audioFixture.writeUInt32LE(8000,40);
const db = new DatabaseSync(':memory:');
db.exec(await readFile('migrations/001_initial.sql', 'utf8'));
db.exec('ALTER TABLE memos ADD COLUMN owner_id TEXT');
db.exec(await readFile('migrations/002_accounts.sql', 'utf8'));
db.exec(await readFile('migrations/003_delight.sql', 'utf8'));
db.exec(await readFile('migrations/004_model_usage.sql', 'utf8'));
db.exec(await readFile('migrations/005_story_videos.sql', 'utf8'));
db.exec(await readFile('migrations/006_story_alignment.sql', 'utf8'));
db.exec(await readFile('migrations/007_story_media.sql', 'utf8'));
db.exec(await readFile('migrations/008_story_limits.sql', 'utf8'));
db.exec(await readFile('migrations/009_story_dispatch.sql', 'utf8'));
db.exec(await readFile("migrations/010_story_shares.sql", "utf8"));
db.exec(await readFile("migrations/011_story_batches.sql", "utf8"));
db.exec(await readFile("migrations/012_story_avatars.sql", "utf8"));
db.exec(await readFile("migrations/013_account_deletion.sql", "utf8"));
db.exec(await readFile("migrations/014_public_moderation.sql", "utf8"));
db.exec(await readFile("migrations/015_plans.sql", "utf8"));
db.exec(await readFile("migrations/016_age_access.sql", "utf8"));
const objects = new Map();
const storyObjects=new Map();
const emails = [];
const authCalls = [];
const transcript = 'Prepare the Harakumo demo next Tuesday morning.';
const token = 'existing.account.token';
let revoked = false;
let rejectClosure = true;
let storageOffline = false;
let completions = 0;
let badPlan = false;
let avatarCalls=0;
let renderStatus;
let imageCalls=0, imageActive=0, imagePeak=0, failImage=0;
const json = (body, status = 200) => Response.json(body, { status });
let receiptWrites = 0;
const outbound = async (request) => {
  const url = new URL(request.url);
  if (url.hostname === 'api.storekit-sandbox.apple.com') {
    assert.match(request.headers.get('authorization'), /^Bearer [^.]+[.][^.]+[.][^.]+$/);
    if (url.pathname !== '/inApps/v1/transactions/456')
      return Response.json({errorCode:4040010}, {status:404});
    const now = Date.now();
    const transaction = {
      transactionId:'456', environment:'Sandbox', bundleId:'app.thoughtjar.ios',
      productId:'app.thoughtjar.ios.plus.monthly',
      appAccountToken:db.prepare("SELECT account_token FROM account_plans WHERE owner_id='alice'").get().account_token,
      purchaseDate:now, signedDate:now, expiresDate:now+3600000,
    };
    const payload = Buffer.from(JSON.stringify(transaction)).toString('base64url');
    return Response.json({signedTransactionInfo:`synthetic.${payload}.signature`});
  }
  if(url.hostname==='renderer.invalid' && request.method==='DELETE'){
    for(const key of storyObjects.keys())if(key.startsWith(url.pathname))storyObjects.delete(key);
    return new Response(null,{status:204});
  }
  if(url.hostname==='renderer.invalid' && /\/(reference|visual)\//.test(url.pathname)){
    assert.equal(request.headers.get('authorization'),'Bearer synthetic-media');
    if(request.method==='PUT'){
      const bytes=await request.arrayBuffer();
      storyObjects.set(url.pathname,bytes);
      return json({width:640,height:480,bytes:bytes.byteLength,mime:'image/jpeg'});
    }
    return new Response(storyObjects.get(url.pathname),{headers:{'content-type':'image/jpeg'}});
  }
  if(url.hostname==='renderer.invalid' && url.pathname==='/private/scan')return json({keys:[],cursor:''});
  if(url.hostname==='renderer.invalid' && url.pathname.includes('/render/')){
    assert.equal(request.headers.get('authorization'),'Bearer synthetic-media');
    const [, ,projectId,,id]=url.pathname.split('/');
    if(request.method==='GET')return renderStatus?.id===id?json(renderStatus):json({},404);
    const form=await request.formData();
    assert.deepEqual(Buffer.from(await form.get('audio').arrayBuffer()),audioFixture);
    const timeline=JSON.parse(form.get('timeline'));
    assert.equal(timeline.captions[0].text,transcript);
    assert.equal(timeline.style,'caption-story');
    renderStatus={id,projectId,revision:Number(form.get('revision')),aspect:'portrait',durationMs:1000,state:'running',progress:42};
    return json(renderStatus);
  }
  if(url.hostname==='renderer.invalid' && url.pathname.includes('/video/')){
    assert.equal(request.headers.get('authorization'),'Bearer synthetic-media');
    const partial=request.headers.get('range')==='bytes=2-5';
    return new Response(partial?'2345':'0123456789',{status:partial?206:200,headers:{'content-type':'video/mp4','content-length':partial?'4':'10',...(partial?{'content-range':'bytes 2-5/10'}:{})}});
  }
  if(url.hostname==='renderer.invalid' && url.pathname==='/private/wake') {
    assert.equal(request.headers.get('authorization'),'Bearer synthetic-media');
    return json({},202);
  }
  if (url.hostname === 'harakumo.com') {
    assert.equal(request.headers.get('authorization'), url.pathname.startsWith('/api/auth-pools/') ? 'Bearer synthetic-auth-secret' : 'Bearer synthetic-project-key');
    const body = await request.json();
    if (url.pathname.endsWith('/verify')) return json({ valid: body.token === token && !revoked, claims: { sub: 'alice', email: 'test@example.invalid', email_verified: true } });
    if (url.pathname === '/api/auth-pools/21') {
      authCalls.push(body.action);
      if (body.action === 'delete-account') {
        assert.equal(body.token, token);
        assert.equal(body.password, 'synthetic-password');
        if (rejectClosure) return json({ deleted: false });
        revoked = true;
        return json({ deleted: true });
      }
      if (body.action === 'login' && body.password === 'wrong-password')
        return json({ code: 'invalid_credentials' }, 400);
      if (body.action === 'logout') { revoked = true; return json({ ok: true }); }
      if (body.action === 'login') { revoked = false; return json({ token }); }
      return json({ ok: true });
    }
    if (url.pathname === '/api/databases/27') {
      if (body.sql.startsWith('INSERT OR IGNORE INTO account_deletion_receipts')) {
        receiptWrites++;
        if (receiptWrites === 1) return json({}, 503);
      }
      return json({ results: db.prepare(body.sql).all(...(body.params ?? [])) });
    }
    if (url.pathname === '/api/storage/15') {
      if (body.method === 'delete' && storageOffline) return json({}, 503);
      if (body.method === 'delete') { objects.delete(body.key); return json({ ok: true }); }
      return json({ url: `https://storage.test/${body.key}`, expiresAt: new Date(Date.now() + 900000).toISOString() });
    }
    if (url.pathname === '/api/mail/send') { emails.push(body); return json({ message: { status: 'sent' } }); }
  }
  if (url.hostname === 'storage.test') {
    const key = url.pathname.slice(1);
    if (request.method === 'PUT') { objects.set(key, new Uint8Array(await request.arrayBuffer())); return new Response(null, { status: 200 }); }
    const bytes = objects.get(key);
    if (!bytes) return new Response('Missing', { status: 404 });
    const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('range') ?? '');
    if (range) return new Response(bytes.slice(Number(range[1]), Number(range[2]) + 1), { status: 206, headers: { 'content-range': `bytes ${range[1]}-${range[2]}/${bytes.length}`, 'content-type': 'audio/webm' } });
    return new Response(bytes, { headers: { 'content-type': 'audio/webm' } });
  }
  if (url.hostname === 'api.openai.com') {
    assert.equal(request.headers.get('authorization'), 'Bearer synthetic-openai-key');
    if(url.pathname==='/v1/images/generations'){
      const options=await request.json();
      assert.equal(options.n,1);
      assert.equal(options.size,'1536x1024');
      assert.equal(options.output_format,'jpeg');
      assert.match(options.prompt,/turnaround sheet/);
      assert.match(options.prompt,/four heads tall/);
      assert.doesNotMatch(options.prompt,/Alex/);
      assert.deepEqual(JSON.parse(options.prompt.split('\n').at(-1)),{description:'Silver hoops and a burgundy sweater'});
      assert.equal(options.image,undefined);
      avatarCalls++;
      return json({data:[{b64_json:'AQID'}]});
    }
    if(url.pathname==='/v1/images/edits'){
      const form=await request.formData();
      const inputs=[...form.values()].filter(item=>typeof item!=='string');
      assert.equal(inputs.length,1);
      assert.equal(await inputs[0].text(),'synthetic-image');
      assert.match(form.get('prompt'),/four heads tall/);
      assert.match(form.get('prompt'),/one crisp cel shadow/);
      if(form.get('prompt').includes('turnaround sheet')){
        assert.doesNotMatch(form.get('prompt'),/single edge-to-edge scene/);
        assert.equal(form.get('size'),'1536x1024');
        assert.equal(form.get('n'),'1');
        assert.doesNotMatch(form.get('prompt'),/Alex/);
        avatarCalls++;
        return json({data:[{b64_json:'AQID'}]});
      }
      assert.match(form.get('prompt'),/avoid stock shorthand/);
      assert.match(form.get('prompt'),/to the bottom edge/);
      assert.doesNotMatch(form.get('prompt'),/lower quarter.*for captions/i);
      assert.match(form.get('prompt'),/ONE character/);
      assert.doesNotMatch(form.get('prompt'),/gouache|Alex/);
      const call=++imageCalls;
      imagePeak=Math.max(imagePeak,++imageActive);
      await new Promise(resolve=>setTimeout(resolve,100));
      imageActive--;
      if(call===failImage)return json({error:{message:'synthetic failure'}},503);
      return json({data:[{b64_json:'AQID'}],usage:{input_tokens:1,output_tokens:1}});
    }
    if(url.pathname==='/v1/responses'){
      const body=await request.json();
      assert.equal(body.store,false);
      assert.deepEqual(body.tools,[]);
      const rewrite=body.text.format.name==='story_descriptions';
      if(rewrite){
        assert.match(body.instructions,/visual metaphors/);
        assert.doesNotMatch(body.input,/Alex|referenceIds/);
      }
      const illustrated=body.text.format.schema.properties.scenes.items.properties.description;
      assert.match(body.instructions,/compare neighboring scenes/);
      if(illustrated){
        assert.match(body.instructions,/avoid stock shorthand/);
        assert.match(body.instructions,/Omit caption placement/);
        assert.doesNotMatch(body.instructions,/lower quarter.*for captions/i);
        assert.match(body.instructions,/2D character cartoon/);
        assert.doesNotMatch(body.instructions,/gouache/);
      }
      const text=JSON.stringify({scenes:[rewrite?{index:0,description:'Sunlight over market stalls'}:{firstCaption:0,focusCaption:badPlan?99:0,shot:'Wide view',direction:{motion:'pull-back',transition:'cut'},...(illustrated?{description:'A quiet market at dawn'}:{})}]});
      return json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text,annotations:[]}]}],usage:{input_tokens:120,output_tokens:30}});
    }
    if (url.pathname === '/v1/live/sessions') {
      const body = await request.json();
      assert.equal(body.session.model, 'gpt-live-1.1');
      assert.equal(body.session.store, false);
      assert.equal(body.session.delegation.type, 'client');
      assert.equal(body.session.audio.output.voice, 'cedar');
      return json({ session: { id: 'live_synthetic' }, transport: { type: 'webrtc', sdp: 'v=0 synthetic answer' } });
    }
    if (url.pathname === '/v1/audio/transcriptions') {
      const form = await request.formData(); assert(form.get('file').size > 0);
      if(form.get('model')==='whisper-1')return json({text:transcript,duration:1,words:transcript.split(' ').map((word,i)=>({word,start:i/10,end:(i+1)/10})),segments:[{text:transcript,start:0,end:0.9,avg_logprob:-0.1,compression_ratio:1,no_speech_prob:0}]});
      return json({ text: transcript });
    }
    if (url.pathname === '/v1/audio/speech') return new Response('synthetic mp3', { headers: { 'content-type': 'audio/mpeg' } });
    if (url.pathname === '/v1/chat/completions') {
      completions++;
      const body = await request.json(); const system = body.messages[0].content;
      let content;
      if (system.includes('organize private')) content = { title: 'Harakumo demo', summary: 'Prepare a demo.', tags: ['work'], pullQuote: transcript, mood: 'hopeful', energy: 'steady' };
      else if (system.includes('Extract one actionable')) content = { title: 'Prepare demo', description: 'Prepare the demo.', suggestedTime: 'null' };
      else if (system.includes('Find exact contiguous')) { const input = JSON.parse(body.messages[1].content); content = { evidence: input.memos.filter((m) => m.text.includes(transcript)).slice(0,12).map((m) => ({ id: m.id, quote: transcript, relevance: 10 })) }; }
      else if (system.includes('Answer using only')) { const input = JSON.parse(body.messages[1].content); content = { answer: 'You planned to prepare the Harakumo demo.', sourceIds: [input.evidence[0].id] }; }
      else return json({ choices: [{ message: { content: '- [ ] Prepare the Harakumo demo.' } }] });
      return json({ choices: [{ message: { content: JSON.stringify(content) } }] });
    }
  }
  throw new Error(`Unexpected outbound request: ${request.method} ${url.origin}${url.pathname}`);
};
const appleKey = generateKeyPairSync('ec', {namedCurve:'prime256v1'}).privateKey.export({type:'pkcs8',format:'pem'});
const packaged = { modules: true, scriptPath: 'edge-dist/worker.js', compatibilityDate: '2026-07-30', compatibilityFlags: ['nodejs_compat'], port: 0, bindings: { APPLE_IAP_PRIVATE_KEY:appleKey, APPLE_IAP_KEY_ID:'test', APPLE_IAP_ISSUER_ID:'test', APPLE_SANDBOX_OWNER_IDS:'alice', THOUGHTJAR_PLANS:'1', STORY_VIDEOS_ENABLED:'1', STORY_VIDEO_OWNER_ID:'bob, alice', STORY_JOB_SECRET:'synthetic-jobs', STORY_MEDIA_ORIGIN:'https://renderer.invalid', STORY_MEDIA_SECRET:'synthetic-media', HARAKUMO_AUTH_CLIENT_SECRET: 'synthetic-auth-secret', HARAKUMO_API_KEY: 'synthetic-project-key', HARAKUMO_PROJECT_ID: '96', HARAKUMO_DATABASE_ID: '27', HARAKUMO_BUCKET_ID: '15', HARAKUMO_AUTH_POOL_ID: '21', OPENAI_API_KEY: 'synthetic-openai-key' }, outboundService: outbound };
const mf = new Miniflare(packaged);
const base = 'https://voicememo.test';
let cookie = `memo_account=${token}`;
const dispatch = (path, init = {}) => mf.dispatchFetch(base + path, init);
async function rpc(path, input, mutation = false, authenticated = true) {
  const headers = { 'content-type': 'application/json', 'x-voice-memo': '1', origin: base, ...(authenticated ? { cookie } : {}) };
  const response = await dispatch(`/api/trpc/${path}${mutation ? '' : `?input=${encodeURIComponent(JSON.stringify({ json: input }))}`}`, { method: mutation ? 'POST' : 'GET', headers, ...(mutation ? { body: JSON.stringify({ json: input }) } : {}) });
  const data = await response.json();
  return { status: response.status, headers: response.headers, data: data.result?.data?.json, error: data.error };
}
async function voice(input) {
  const response = await dispatch('/api/voice', { method: 'POST', headers: { cookie, origin: base, 'x-voice-memo': '1', 'content-type': 'application/json' }, body: JSON.stringify(input) });
  assert.equal(response.status, 200, await response.clone().text()); return response;
}
try {
  assert.equal((await dispatch('/api/health')).status, 200);
  const htmlResponse = await dispatch('/login'); const html = await htmlResponse.text();
  assert.equal(htmlResponse.status, 200); assert(html.includes('id="root"')); assert(!html.includes('starting page'));
  for (const route of ['/', '/support', '/settings', '/memos/' + randomUUID()]) assert.equal((await dispatch(route)).status, 200);
  for (const route of ['/not-a-route', '/assets/missing.js', '/share/bad-token', '/share/' + randomUUID()]) assert.equal((await dispatch(route)).status, 404);
  const js = /src="([^"]+\.js)"/.exec(html)[1];
  const asset = await dispatch(js); assert(asset.headers.get('cache-control').includes('immutable'));
  assert.equal((await dispatch(js, { headers: { 'if-none-match': asset.headers.get('etag') } })).status, 304);
  assert.equal((await dispatch('/api/voice', { method: 'POST', body: 'raw audio' })).status, 401);
  assert.equal((await rpc('auth.me', undefined, false, false)).status, 401);
  assert.equal((await dispatch('/api/live', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await dispatch('/api/live', { method: 'GET' })).status, 405);
  const liveResponse = await dispatch('/api/live', { method: 'POST', headers: { cookie, origin: base, 'x-voice-memo': '1', 'content-type': 'application/json' }, body: JSON.stringify({ sdp: 'v=0 synthetic offer with audio', voice: 'cedar' }) });
  assert.equal(liveResponse.status, 201);
  assert.equal((await liveResponse.json()).session.id, 'live_synthetic');
  assert.equal((await dispatch('/api/live', { method: 'POST', headers: { cookie, origin: 'https://evil.test', 'x-voice-memo': '1' }, body: '{}' })).status, 401);
  assert.equal((await rpc('auth.me')).data.id, 'alice'); // Existing cookie, no login.
  assert.equal((await rpc('auth.logout', undefined, true)).status, 200);
  assert.equal((await rpc('auth.me')).status, 401);
  const login = await rpc('auth.submit', { action: 'login', email: 'test@example.invalid', password: 'synthetic-password' }, true, false);
  assert.equal(login.status, 200); assert(login.headers.get('set-cookie').includes('HttpOnly')); assert(login.headers.get('set-cookie').includes('Secure')); cookie = login.headers.get('set-cookie').split(';')[0];
  for (const input of [{ action: 'signup', cloudAge: 'adult', email: 'test@example.invalid', password: 'synthetic-password' }, { action: 'send-verification', email: 'test@example.invalid' }, { action: 'verify-email', email: 'test@example.invalid', code: '123456' }, { action: 'forgot-password', email: 'test@example.invalid' }, { action: 'reset-password', email: 'test@example.invalid', code: '123456', password: 'synthetic-new-password' }]) assert.equal((await rpc('auth.submit', input, true, false)).status, 200);
  assert.equal(authCalls.length, 7);
  const id = randomUUID();
  const presign = await rpc('memos.presignUpload', { memoId: id, contentType: 'audio/wav', size: audioFixture.length, durationMs: 1000 }, true);
  assert.equal(presign.status, 200);
  await outbound(new Request(presign.data.url, { method: 'PUT', body: audioFixture }));
  const ready = await rpc('memos.confirmUpload', { memoId: id }, true);
  assert.equal(ready.status, 200, JSON.stringify(ready)); assert.equal(ready.data.status, 'ready'); assert.equal(ready.data.mood, 'hopeful');
  assert.equal((await rpc('memos.byId', { id })).data.transcript, transcript);
  // Simulate a small spelling difference between the original memo and the timing pass.
  db.prepare("UPDATE memos SET transcript=? WHERE id=?").run(transcript.replace('Harakumo','Harakuma'),id);
  const requestId = randomUUID();
  const creation = { memoId: id, style: 'caption-story', aspect: 'portrait', requestId };
  assert.equal((await rpc('stories.create', creation, true, false)).status, 401);
  assert.equal((await dispatch('/api/story/advance', {method:'POST'})).status, 404);
  for(const audience of ['bob','','bob,alice2','*,alice','alice,']) {
    await mf.setOptions({...packaged,bindings:{...packaged.bindings,STORY_VIDEO_OWNER_ID:audience}});
    assert.equal((await rpc('stories.state',{memoId:id})).data,null);
    assert.equal((await rpc('stories.create',creation,true)).status,404);
  }
  for(const audience of ['alice','alice,bob','*']) {
    await mf.setOptions({...packaged,bindings:{...packaged.bindings,STORY_VIDEO_OWNER_ID:audience}});
    assert.notEqual((await rpc('stories.state',{memoId:id})).data,null);
  }
  await mf.setOptions(packaged);
  for(let attempt=0;attempt<2;attempt++) assert.equal((await rpc('stories.create', creation, true)).data, requestId);
  const storyState = async () => (await rpc('stories.state', {memoId:id})).data;
  const queued = await storyState();
  assert.equal(queued.jobs.length,1);
  assert.equal(queued.jobs[0].state,'queued');
  assert.equal((await rpc('stories.cancel', queued.jobs[0].id,true)).status,200);
  assert.equal((await storyState()).jobs[0].state,'cancelled');
  const advance=async()=>assert.equal((await dispatch('/api/story/advance',{method:'POST',headers:{authorization:'Bearer synthetic-jobs'}})).status,204);
  assert.equal((await rpc('stories.start',{projectId:requestId,revision:0,phase:'plan',requestId:randomUUID()},true)).status,200);
  await advance();
  const planned=await storyState();
  assert.equal(planned.jobs[0].state,'succeeded',JSON.stringify(planned.jobs[0]));
  assert.equal(planned.board.captions[0].text,transcript);
  assert.equal(planned.board.reviewCaptions,true);
  const sceneId=planned.board.scenes[0].id;
  assert.deepEqual(planned.board.scenes[0].direction,{motion:"pull-back",transition:"cut"});
  const change = {projectId:requestId,revision:1,change:{type:'scene',id:sceneId,description:'Alpine garden',personIds:[]}};
  assert.equal((await rpc('stories.edit',change,true)).status,200);
  assert.equal((await rpc('stories.edit',change,true)).status,409);
  assert.equal((await storyState()).board.scenes[0].description,'Alpine garden');
  assert.deepEqual((await storyState()).board.scenes[0].direction,planned.board.scenes[0].direction);
  assert.equal((await rpc('stories.start',{projectId:requestId,revision:2,phase:'render',requestId:randomUUID()},true)).status,409);
  assert.equal((await rpc('stories.start',{projectId:requestId,revision:2,phase:'render',reviewedCaptions:true,requestId:randomUUID()},true)).status,200);
  assert.equal((await storyState()).jobs[0].phase,'render');
  const renderJob=(await storyState()).jobs[0].id;
  await advance();
  assert.equal((await storyState()).progress,42);
  const notify=async (id,token='synthetic-jobs')=>(await dispatch('/api/story/advance',{method:'POST',headers:{authorization:'Bearer '+token,'x-story-render':id}})).status;
  assert.equal(await notify(renderJob,'wrong'),404);
  assert.equal(await notify('bad'),400);
  assert.equal(await notify(randomUUID()),204);
  assert.equal((await storyState()).jobs[0].attempt,1);
  renderStatus={...renderStatus,state:'succeeded',metrics:{bytes:10,renderMs:123}};
  assert.equal(await notify(renderJob),204);
  assert.equal(await notify(renderJob),204);
  assert.equal((await storyState()).jobs[0].attempt,2);
  assert.equal((await storyState()).jobs[0].state,'succeeded');
  assert.equal(db.prepare('SELECT count(*) AS n FROM story_paid_steps').get().n,2);
  assert.equal(db.prepare('SELECT count(*) AS n FROM story_usage').get().n,3);
  const playback='/api/story/'+requestId+'/video/'+renderJob;
  assert.equal((await dispatch(playback)).status,404);
  assert.equal((await dispatch(playback+'?download',{headers:{cookie}})).status,200);
  assert.equal((await storyState()).links.length,0);
  const share=async()=>{
    assert.equal((await rpc('stories.share',{job:renderJob,days:1,confirmed:true},true)).status,200);
    return '/api/story/share/'+(await storyState()).links[0].token;
  };
  const link=await share();
  const part=await dispatch(link,{headers:{range:'bytes=2-5'}});
  assert.equal(part.status,206);
  assert.equal(part.headers.get('content-range'),'bytes 2-5/10');
  assert.equal(await part.text(),'2345');
  assert.equal((await dispatch(link,{headers:{range:'bytes=12-16'}})).status,416);
  await mf.setOptions({...packaged,bindings:{...packaged.bindings,STORY_VIDEOS_ENABLED:'0'}});
  assert.equal((await storyState()).enabled,false);
  assert.equal((await rpc('stories.create',{...creation,requestId:randomUUID()},true)).status,404);
  assert.equal((await rpc('stories.start',{projectId:requestId,revision:2,phase:'render',requestId:randomUUID()},true)).status,404);
  assert.equal(await (await dispatch(playback+'?download',{headers:{cookie}})).text(),'0123456789');
  assert.equal((await rpc('stories.revoke',renderJob,true)).status,200);
  await mf.setOptions(packaged);
  assert.equal((await dispatch(link)).status,404);
  const expired=await share();
  db.prepare('UPDATE story_shares SET expires_ms=1 WHERE job_id=?').run(renderJob);
  assert.equal((await dispatch(expired)).status,404);
  const deleted=await share();
  assert.equal((await rpc('stories.remove',requestId,true)).status,200);
  assert.equal((await storyState()).video,null);
  assert.equal((await dispatch(deleted)).status,404);
  const recovery=randomUUID();
  badPlan=true;
  assert.equal((await rpc('stories.create',{...creation,requestId:recovery},true)).status,200);
  assert.equal((await rpc('stories.draft',{projectId:recovery},true)).status,409);
  await advance();
  badPlan=false;
  assert.equal((await storyState()).jobs[0].error,'invalid_output');
  assert.equal((await storyState()).canDraft,true);
  const ops=db.prepare("SELECT operations FROM model_usage WHERE owner_id='alice'").get().operations;
  assert.equal((await rpc('stories.draft',{projectId:recovery},true,false)).status,401);
  assert.equal((await rpc('stories.draft',{projectId:recovery},true)).status,200);
  assert.equal((await rpc('stories.draft',{projectId:recovery},true)).status,409);
  assert.equal((await storyState()).board.reviewCaptions,true);
  assert.equal((await storyState()).board.scenes[0].description,transcript);
  assert.equal(db.prepare("SELECT operations FROM model_usage WHERE owner_id='alice'").get().operations,ops);
  assert.equal((await rpc('stories.remove',recovery,true)).status,200);
  const illustrated=randomUUID();
  const person=randomUUID();
  assert.equal((await rpc('stories.create',{...creation,requestId:illustrated,style:'illustrated-memories',illustrationStyle:'cartoon'},true)).status,200);
  await advance();
  const firstScene=(await storyState()).board.scenes[0];
  assert.equal(firstScene.description,'A quiet market at dawn');
  const referencePath='/api/story/'+illustrated+'/reference/';
  const photoUpload=(revision,extra={})=>dispatch(referencePath+person,{method:'POST',headers:{cookie,origin:base,'x-voice-memo':'1','x-revision':String(revision),'x-label':'Alex','content-type':'image/jpeg',...extra},body:'synthetic-image'});
  assert.equal((await photoUpload(1)).status,404);
  assert.equal((await photoUpload(1,{'x-permission':'yes',origin:'https://other.invalid'})).status,404);
  assert.equal((await photoUpload(1,{'x-permission':'yes'})).status,204);
  const reference=(await storyState()).board.people[0].referenceIds[0];
  assert.equal((await dispatch(referencePath+reference)).status,404);
  assert.equal((await dispatch(referencePath.replace('/reference/','/visual/')+reference,{headers:{cookie}})).status,404);
  assert.equal((await rpc('stories.edit',{projectId:illustrated,revision:2,change:{type:'scene',id:firstScene.id,description:'At the market',personIds:[person]}},true)).status,200);
  assert.equal((await rpc('stories.start',{projectId:illustrated,revision:3,phase:'generate',sceneId:firstScene.id,requestId:randomUUID()},true)).status,200);
  await advance();
  const generated=await storyState();
  assert.equal(generated.jobs[0].state,'succeeded',JSON.stringify(generated.jobs[0]));
  assert.equal(generated.board.scenes[0].assetIds.length,1);
  const improve={projectId:illustrated,revision:4,mode:'poetic'};
  assert.equal((await rpc('stories.improve',improve,true,false)).status,401);
  assert.equal((await rpc('stories.improve',{...improve,revision:3},true)).status,409);
  const suggestions=await rpc('stories.improve',improve,true);
  assert.deepEqual(suggestions.data,[{id:firstScene.id,description:'Sunlight over market stalls'}]);
  assert.deepEqual((await storyState()).board,generated.board);
  const apply={projectId:illustrated,revision:4,change:{type:'descriptions',scenes:suggestions.data}};
  assert.equal((await rpc('stories.edit',apply,true)).status,200);
  assert.equal((await rpc('stories.edit',apply,true)).status,409);
  generated.board.scenes[0].description=suggestions.data[0].description;
  assert.deepEqual((await storyState()).board,generated.board);
  // Seed a seven-scene board including one existing illustration.
  const multi=structuredClone(generated.board);
  multi.scenes=Array.from({length:7},(_,i)=>({
    ...multi.scenes[0],personIds:i?[]:[person],id:i?randomUUID():firstScene.id,assetIds:i?[]:multi.scenes[0].assetIds,
    startMs:i*140,endMs:i===6?1000:(i+1)*140,
  }));
  db.prepare('INSERT INTO story_revisions(project_id,revision,storyboard_json) VALUES(?,6,?)').run(illustrated,JSON.stringify(multi));
  const assign={projectId:illustrated,revision:6,change:{type:'assignMissing',personId:person}};
  assert.equal((await rpc('stories.edit',assign,true,false)).status,401);
  assert.equal((await rpc('stories.edit',{...assign,change:{...assign.change,personId:randomUUID()}},true)).status,409);
  assert.equal((await rpc('stories.edit',assign,true)).status,200);
  const assigned=await storyState();
  assert.equal(assigned.video.settings.illustrationStyle,'cartoon');
  assert.deepEqual(assigned.board.scenes[0],multi.scenes[0]);
  for(const scene of assigned.board.scenes)assert.deepEqual(scene.personIds,[person]);
  assert.equal((await rpc('stories.edit',assign,true)).status,409);
  const batch={projectId:illustrated,revision:7,phase:'generate',missingOnly:true,requestId:randomUUID()};
  assert.equal((await rpc('stories.start',batch,true,false)).status,401);
  assert.equal((await rpc('stories.start',{...batch,sceneId:firstScene.id},true)).status,409);
  const queuedBatch=await rpc('stories.start',batch,true);
  assert.equal(queuedBatch.status,200);
  assert.equal((await rpc('stories.start',batch,true)).data,queuedBatch.data);
  await advance();
  const half=await storyState();
  assert.equal(half.jobs[0].state,'queued',JSON.stringify(half.jobs[0]));
  assert.equal(half.video.revision,8);
  assert.equal(half.board.scenes.filter(s=>s.assetIds.length).length,4);
  assert.deepEqual(half.board.scenes[0],multi.scenes[0]);
  assert.equal(imagePeak,3);
  assert.equal(imageCalls,4);
  assert.equal((await rpc('stories.cancel',half.jobs[0].id,true)).status,200);
  await advance();
  assert.equal(imageCalls,4);
  failImage=6;
  assert.equal((await rpc('stories.start',{...batch,revision:8,requestId:randomUUID()},true)).status,200);
  await advance();
  const partial=await storyState();
  assert.equal(partial.board.scenes.filter(s=>s.assetIds.length).length,6);
  assert.equal(imageCalls,7);
  assert.equal((await rpc('stories.start',{...batch,revision:9,requestId:randomUUID()},true)).status,200);
  await advance();
  const full=await storyState();
  assert.equal(full.board.scenes.filter(s=>s.assetIds.length).length,7);
  assert.equal(imageCalls,8);
  assert.equal((await rpc('stories.start',{...batch,revision:10,requestId:randomUUID()},true)).status,409);
  assert.equal((await photoUpload(10,{'x-permission':'yes','x-replace':reference})).status,204);
  assert.equal((await dispatch(referencePath+reference,{headers:{cookie}})).status,404);
  assert.deepEqual((await storyState()).board.scenes[0].assetIds,[]);
  await advance();
  assert.equal(storyObjects.has(referencePath.replace('/api/story/','/private/')+reference),false);
  assert.equal((await rpc('stories.remove',illustrated,true)).status,200);
  await advance();
  assert.equal(storyObjects.size,0);
  const avatarUrl='/api/story/avatars/';
  const submitAvatar=(action,requestId,extra={},body='synthetic-image')=>dispatch(avatarUrl+action+'/'+requestId,{
    method:'POST',headers:{cookie,origin:base,'x-voice-memo':'1','x-permission':'yes','x-label':'Alex','content-type':'image/jpeg',...extra},body,
  });
  const draftKey=randomUUID();
  assert.equal((await submitAvatar('generate',draftKey,{'x-permission':'no'})).status,404);
  assert.equal((await submitAvatar('generate',draftKey,{origin:'https://other.invalid'})).status,404);
  assert.equal(avatarCalls,0);
  const firstDraft=await submitAvatar('generate',draftKey);
  assert.equal(firstDraft.status,200);
  assert.equal(firstDraft.headers.get('cache-control'),'private, no-store');
  assert.equal((await submitAvatar('generate',draftKey)).status,429);
  assert.equal(avatarCalls,1);
  const retry=await submitAvatar('generate',randomUUID());
  assert.equal(retry.status,200);
  assert.equal(storyObjects.size,0);
  assert.deepEqual((await storyState()).avatars,[]);
  assert.equal((await submitAvatar('save',randomUUID(),{},await retry.arrayBuffer())).status,204);
  const [avatar]=(await storyState()).avatars;
  assert.equal(avatar.label,'Alex');
  const sheet=avatarUrl+'sheet/'+avatar.id;
  assert.equal((await dispatch(sheet)).status,404);
  assert.equal((await dispatch(sheet,{headers:{cookie}})).status,200);
  db.prepare("UPDATE story_avatars SET owner_id='bob'").run();
  assert.deepEqual((await storyState()).avatars,[]);
  assert.equal((await dispatch(sheet,{headers:{cookie}})).status,404);
  assert.equal((await submitAvatar('remove',avatar.id)).status,404);
  db.prepare("UPDATE story_avatars SET owner_id='alice'").run();
  const projects=[randomUUID(),randomUUID()];
  for(const project of projects){
    assert.equal((await rpc('stories.create',{...creation,requestId:project,style:'illustrated-memories',illustrationStyle:'cartoon'},true)).status,200);
    await advance();
    const attach=(id,revision)=>dispatch('/api/story/'+project+'/avatar/'+id,{method:'POST',headers:{cookie,origin:base,'x-voice-memo':'1','x-revision':String(revision)}});
    assert.equal((await attach(draftKey,1)).status,404);
    assert.equal((await attach(avatar.id,0)).status,404);
    assert.equal((await attach(avatar.id,1)).status,204);
    assert.equal((await attach(avatar.id,2)).status,404);
    const state=(await rpc('stories.state',{memoId:id,projectId:project})).data;
    assert.equal(state.board.people[0].label,'Alex');
    assert.deepEqual(state.board.scenes[0].personIds,[]);
  }
  assert.equal((await rpc('stories.remove',projects[0],true)).status,200);
  await advance();
  assert.equal((await dispatch(sheet,{headers:{cookie}})).status,200);
  assert.equal((await submitAvatar('remove',avatar.id)).status,204);
  assert.equal((await dispatch(sheet,{headers:{cookie}})).status,404);
  await advance();
  const copy=(await storyState()).board.people[0].referenceIds[0];
  assert.equal((await dispatch('/api/story/'+projects[1]+'/reference/'+copy,{headers:{cookie}})).status,200);
  assert.equal((await rpc('stories.remove',projects[1],true)).status,200);
  assert.equal((await submitAvatar('save',randomUUID())).status,204);
  assert.equal(avatarCalls,2);
  const promptKey=randomUUID(), promptHeaders={'content-type':'text/plain'};
  const describe=(body,extra={})=>submitAvatar('describe',promptKey,{...promptHeaders,...extra},body);
  assert.equal((await describe('hello',{'x-permission':'no'})).status,404);
  assert.equal((await describe('hello',{'content-type':'image/jpeg'})).status,415);
  assert.equal((await describe('   ')).status,400);
  assert.equal((await describe('x'.repeat(1001))).status,400);
  const promptDraft=await describe(' Silver hoops and a burgundy sweater ');
  assert.equal(promptDraft.status,200);
  assert.equal(promptDraft.headers.get('cache-control'),'private, no-store');
  const promptSheet=await promptDraft.arrayBuffer();
  assert.deepEqual([...new Uint8Array(promptSheet)],[1,2,3]);
  assert.equal((await describe('Silver hoops and a burgundy sweater')).status,429);
  assert.equal(avatarCalls,3);
  assert.equal((await storyState()).avatars.length,1);
  assert.equal((await submitAvatar('save',randomUUID(),{},promptSheet)).status,204);
  assert.equal((await storyState()).avatars.length,2);
  assert.equal((await submitAvatar('remove',(await storyState()).avatars[0].id)).status,204);
  assert.equal((await submitAvatar('remove',(await storyState()).avatars[0].id)).status,204);
  await advance();
  assert.equal(storyObjects.size,0);
  assert.equal((await rpc('memos.byId',{id})).data.transcript,transcript.replace('Harakumo','Harakuma'));
  db.prepare("UPDATE memos SET transcript=? WHERE id=?").run(transcript,id);
  assert.equal((await rpc('memos.list', { search: 'Harakumo' })).data.memos.length, 1);
  const old = randomUUID();
  db.prepare('INSERT INTO memos (id,owner_id,created_at,updated_at,status,audio_key,audio_bytes,audio_content_type,duration_ms,transcript,title) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(old,'alice','2026-11-29T10:00:00.000Z','2026-11-29T10:00:00.000Z','ready','old/audio.webm',10,'audio/webm',47000,transcript,'Old memo'); objects.set('old/audio.webm', new TextEncoder().encode('abcdefghij'));
  for (const memo of [id, old]) {
    const audio = await dispatch(`/api/audio/${memo}`, { headers: { cookie, range: 'bytes=2-5' } }); assert.equal(audio.status, 206); assert.equal((await audio.arrayBuffer()).byteLength, 4);
  }
  assert.equal((await dispatch(`/api/audio/${old}`)).status, 401);
  assert.equal((await rpc('memos.turnInto', { id, kind: 'todo', requestId: randomUUID() }, true)).status, 402);
  const plan = () => db.prepare("SELECT * FROM account_plans WHERE owner_id='alice'").get();
  assert.equal(plan().audio_ms,1000);
  db.exec("UPDATE account_plans SET questions=5 WHERE owner_id='alice'");
  const questionInput = { question: 'What about the demo?', timezone: 'UTC' };
  const dailyCount = () => db.prepare("SELECT operations FROM model_usage WHERE owner_id='alice'").get().operations;
  const beforeDenial = dailyCount();
  assert.equal((await rpc('memos.ask',questionInput,true)).status,429);
  assert.equal(dailyCount(),beforeDenial);
  db.exec("UPDATE account_plans SET month='2000-01' WHERE owner_id='alice'");
  assert.equal((await rpc('memos.ask',questionInput,true)).status,200);
  assert.equal(plan().questions,1);
  assert.equal(plan().audio_ms,0);
  const purchase = await dispatch('/api/mobile/v1/plan', {
    method:'POST', headers:{authorization:`Bearer ${token}`, 'content-type':'application/json'},
    body:JSON.stringify({transactionId:'456',environment:'Sandbox'}),
  });
  assert.equal(purchase.status,200);
  assert.equal((await purchase.json()).plus,true);
  const draft = await rpc('memos.turnInto', { id, kind: 'todo', requestId: randomUUID() }, true); assert.equal(draft.status, 200);
  assert.equal((await rpc('memos.deleteDraft', { id, draftId: draft.data.id }, true)).status, 200);
  assert.equal((await rpc('memos.reminder', { id }, true)).data.suggestedTime, null);
  assert.equal((await rpc('memos.email', { id, requestId: randomUUID(), to: 'test@example.invalid', includeSummary: true }, true)).status, 200); assert.equal(emails.length, 1);
  const shared = await rpc('memos.share', { id, enabled: true }, true);
  assert.equal((await rpc('memos.shared', { token: shared.data.token }, false, false)).data.transcript, transcript);
  assert.equal((await dispatch('/share/' + shared.data.token)).status, 200);
  const report = { token: shared.data.token, reason: 'Spam or other abuse' };
  assert.equal((await rpc('memos.report', { ...report, reason: 'arbitrary text' }, true, false)).status, 400);
  for (let i = 0; i < 2; i++)
    assert.equal((await rpc('memos.report', report, true, false)).status, 200);
  assert.equal(emails.length, 2);
  assert.equal(emails[1].to, 'nikema@mail.grokbot.com');
  assert(emails[1].text.includes(report.token));
  assert(!emails[1].text.includes(transcript));
  const reserve = db.prepare("INSERT INTO memo_emails(id,owner_id,memo_id,created_at) VALUES(?,'system:reports','system:reports',?)");
  for (let i = 0; i < 59; i++) reserve.run(randomUUID(), new Date().toISOString());
  const urgent = { ...report, reason: 'Harassment, hate or threats' };
  assert.equal((await rpc('memos.report', urgent, true, false)).status, 429);
  assert.equal(emails.length, 2);
  db.prepare("DELETE FROM memo_emails WHERE owner_id='system:reports'").run();
  db.prepare("UPDATE memos SET transcript='I will kill you' WHERE id=?").run(id);
  assert.equal((await dispatch('/share/' + report.token)).status, 404);
  assert.equal((await rpc('memos.byId', { id })).data.shareToken, null);
  assert.equal(db.prepare('SELECT share_token FROM memos WHERE id=?').get(id).share_token, null);
  assert.equal((await rpc('memos.share', { id, enabled: true }, true)).status, 412);
  assert.equal((await rpc('memos.share', { id, enabled: false }, true)).status, 200);
  db.prepare('UPDATE memos SET transcript=? WHERE id=?').run(transcript, id);
  assert.equal((await rpc('memos.report', report, true, false)).status, 404);
  assert.equal(emails.length, 2);
  assert.equal((await dispatch('/share/' + shared.data.token)).status, 404);
  const reissued = await rpc('memos.share', { id, enabled: true }, true);
  db.prepare("INSERT INTO publication_blocks(owner_id) VALUES ('alice')").run();
  assert.equal((await dispatch('/share/' + reissued.data.token)).status, 404);
  assert.equal((await rpc('memos.share', { id: old, enabled: true }, true)).status, 412);
  db.prepare("DELETE FROM publication_blocks WHERE owner_id='alice'").run();
  assert.equal((await rpc('memos.share', { id, enabled: true }, true)).status, 200);
  db.prepare('UPDATE memo_reports SET removed=1 WHERE memo_id=?').run(id);
  assert.equal(db.prepare('SELECT share_token FROM memos WHERE id=?').get(id).share_token, null);
  assert.equal((await rpc('memos.share', { id, enabled: true }, true)).status, 412);
  const answer = await rpc('memos.ask', { question: 'What about the demo?', timezone: 'America/Los_Angeles' }, true); assert.equal(answer.status, 200, JSON.stringify(answer)); assert(answer.data.sources.length > 0);
  const day = { start: '2026-11-29T08:00:00.000Z', end: '2026-11-30T08:00:00.000Z', timezone: 'America/Los_Angeles' };
  assert.equal((await rpc('memos.digest', day)).status, 200); const count = completions;
  assert.equal((await rpc('memos.digest', day)).status, 200); assert.equal(completions, count);
  const question = await (await voice({ action: 'presign', contentType: 'audio/webm', size: 10 })).json();
  await outbound(new Request(question.url, { method: 'PUT', body: '0123456789' }));
  assert.equal((await (await voice({ action: 'transcribe', ticket: question.ticket })).json()).text, transcript);
  assert.equal(await (await voice({ text: answer.data.answer })).text(), 'synthetic mp3');
  assert.equal((await rpc('memos.delete', { id }, true)).status, 200);
  assert.equal((await rpc('memos.byId', { id })).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memo_actions WHERE memo_id=?').get(id).n, 0);
  assert.equal((await dispatch('/api/voice', { method: 'POST', headers: { cookie, origin: 'https://evil.test', 'x-voice-memo': '1', 'content-type': 'application/json' }, body: JSON.stringify({ text: 'no' }) })).status, 401);
  // Native API exercises the same real router and synthetic providers in workerd.
  const mobileHeaders = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const mobileLogin = await dispatch('/api/mobile/v1/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'test@example.invalid', password: 'synthetic-password' }) });
  assert.equal(mobileLogin.status, 200);
  assert.equal((await mobileLogin.json()).token, token);
  assert.equal(mobileLogin.headers.get('set-cookie'), null);
  assert.equal((await dispatch('/api/mobile/v1/session', { headers: mobileHeaders })).status, 200);
  const planResponse = await dispatch('/api/mobile/v1/plan', { headers: mobileHeaders });
  assert.equal(planResponse.status,200);
  const plus = await planResponse.json();
  assert.equal(plus.plus,true);
  assert.equal(plus.minutes,300);
  assert.equal(plus.questions,100);
  assert.equal((await dispatch('/api/mobile/v1/plan', { method:'POST',headers:mobileHeaders,body:JSON.stringify({plus:true}) })).status,400);
  const missingPurchase = await dispatch('/api/mobile/v1/plan', {
    method:'POST', headers:mobileHeaders, body:JSON.stringify({transactionId:'123',environment:'Sandbox'}),
  });
  assert.equal(missingPurchase.status,502,await missingPurchase.text());
  const nativeLive = await dispatch('/api/mobile/v1/live', { method: 'POST', headers: mobileHeaders, body: JSON.stringify({ sdp: 'v=0 synthetic mobile offer', voice: 'cedar' }) });
  assert.equal(nativeLive.status, 201);
  assert.deepEqual(await nativeLive.json(), { session: { id: 'live_synthetic' }, transport: { sdp: 'v=0 synthetic answer' } });
  assert.equal((await dispatch('/api/mobile/v1/memos', { headers: { cookie } })).status, 401);
  assert.equal((await dispatch('/api/mobile/v1/login', { method: 'POST', headers: { origin: base }, body: '{}' })).status, 403);
  const nativeID = randomUUID();
  const nativeUpload = await dispatch('/api/mobile/v1/uploads', { method: 'POST', headers: mobileHeaders, body: JSON.stringify({ memoId: nativeID, contentType: 'audio/wav', size: audioFixture.length, durationMs: 1 }) });
  assert.equal(nativeUpload.status, 200);
  const nativeSigned = await nativeUpload.json();
  const setSharing = (memoId, enabled) => dispatch(`/api/mobile/v1/memos/${memoId}/share`, {
    method: 'POST', headers: mobileHeaders, body: JSON.stringify({ enabled }),
  });
  assert.equal((await setSharing(nativeID, true)).status, 412);
  await outbound(new Request(nativeSigned.url, { method: 'PUT', body: audioFixture }));
  const nativeConfirm = await dispatch(`/api/mobile/v1/memos/${nativeID}/confirm`, { method: 'POST', headers: mobileHeaders });
  assert.equal(nativeConfirm.status, 200);
  assert.equal((await nativeConfirm.json()).status, 'ready');
  assert.equal(plan().audio_ms,1000);
  const nativeDetail = await dispatch(`/api/mobile/v1/memos/${nativeID}`, { headers: mobileHeaders });
  const preview = await nativeDetail.json();
  assert.equal(preview.transcript, transcript);
  assert.equal(preview.shareToken, null);
  // A newer matching memo owned by someone else must never win the citation.
  db.prepare("UPDATE memos SET owner_id='bob', created_at='2099-01-01T00:00:00Z' WHERE id=?").run(old);
  assert.equal((await dispatch(`/api/mobile/v1/memos/${old}`, { headers: mobileHeaders })).status, 404);
  const selected = randomUUID(), sibling = randomUUID(), foreign = randomUUID();
  const now = new Date().toISOString();
  const addDraft = db.prepare("INSERT INTO memo_actions (id, memo_id, kind, content, created_at) VALUES (?, ?, 'todo', ?, ?)");
  addDraft.run(selected, nativeID, 'Remove this', now);
  addDraft.run(sibling, nativeID, 'Keep this', now);
  addDraft.run(foreign, old, 'Private', now);
  assert.equal((await setSharing(old, true)).status, 404);
  assert.equal((await setSharing(nativeID, 'false')).status, 400);
  const publicToken = (await (await setSharing(nativeID, true)).json()).token;
  const publicPath = '/share/' + publicToken;
  assert.equal((await dispatch(publicPath)).status, 200);
  assert.deepEqual((await rpc('memos.shared', { token: publicToken }, false, false)).data, {
    title: preview.title, summary: preview.summary, pull_quote: preview.pullQuote, transcript,
  });
  assert.deepEqual(await (await setSharing(nativeID, true)).json(), { token: publicToken });
  const readToken = async () => (await (await dispatch(`/api/mobile/v1/memos/${nativeID}`, { headers: mobileHeaders })).json()).shareToken;
  assert.equal(await readToken(), publicToken);
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.deepEqual(await (await setSharing(nativeID, false)).json(), { token: null });
    assert.equal(await readToken(), null);
    assert.equal((await dispatch(publicPath)).status, 404);
    assert.equal((await rpc('memos.shared', { token: publicToken }, false, false)).status, 404);
  }
  const replacement = (await (await setSharing(nativeID, true)).json()).token;
  assert.notEqual(replacement, publicToken);
  assert.equal((await dispatch('/share/' + replacement)).status, 200);
  assert.equal((await dispatch(publicPath)).status, 404);
  assert.equal((await setSharing(nativeID, false)).status, 200);
  const deleteDraft = (memoId, draftId) => dispatch(`/api/mobile/v1/memos/${memoId}/drafts/${draftId}`, { method: 'DELETE', headers: mobileHeaders });
  assert.equal((await deleteDraft(old, foreign)).status, 404);
  assert.equal((await deleteDraft(nativeID, foreign)).status, 200);
  assert.equal(db.prepare('SELECT content FROM memo_actions WHERE id=?').get(foreign).content, 'Private');
  for (let attempt = 0; attempt < 2; attempt++) {
    const removed = await deleteDraft(nativeID, selected);
    assert.equal(removed.status, 200);
    assert.deepEqual(await removed.json(), { ok: true });
    const detail = await (await dispatch(`/api/mobile/v1/memos/${nativeID}`, { headers: mobileHeaders })).json();
    assert.equal(detail.transcript, transcript);
    assert.deepEqual(detail.actions.map(action => action.id), [sibling]);
    assert.equal(detail.actions[0].content, 'Keep this');
  }
  const mobileAsk = await dispatch('/api/mobile/v1/memos/ask', { method: 'POST', headers: mobileHeaders, body: JSON.stringify({ question: 'What about the demo?', timezone: 'UTC' }) });
  assert.equal(mobileAsk.status, 200);
  const [citation] = (await mobileAsk.json()).sources;
  assert.equal(citation.id, nativeID);
  assert.equal(citation.quote, transcript);
  const starter = await dispatch('/api/mobile/v1/memos/ask', { method: 'POST', headers: mobileHeaders, body: JSON.stringify({ question: 'What did I talk about in my latest memo?', timezone: 'UTC' }) });
  assert.equal(starter.status, 200);
  const saved = await starter.json();
  assert.equal(saved.answer, 'Prepare a demo.');
  assert.deepEqual(saved.sources, [citation]);
  assert.equal((await dispatch(`/api/mobile/v1/memos/${nativeID}/audio`, { headers: { ...mobileHeaders, range: 'bytes=2-5' } })).status, 206);
  db.prepare("UPDATE memos SET created_at=? WHERE id=?").run(day.start, nativeID);
  const rewind = await dispatch('/api/mobile/v1/memos/digest', { method: 'POST', headers: mobileHeaders, body: JSON.stringify(day) });
  assert.equal(rewind.status, 200);
  const recap = await rewind.json();
  assert.equal(recap.sources[0].id, nativeID);
  const spoken = await dispatch('/api/mobile/v1/speech', { method: 'POST', headers: mobileHeaders, body: JSON.stringify({ text: recap.answer, voice: 'cedar' }) });
  assert.equal(spoken.headers.get('content-type'), 'audio/mpeg');
  assert.equal(await spoken.text(), 'synthetic mp3');
  // Discard is retry-safe, owner scoped, and cannot resurrect a cancelled UUID.
  const discardedID = crypto.randomUUID();
  const discardedInput = { memoId: discardedID, contentType: 'audio/mp4', size: 8, durationMs: 1000 };
  assert.equal((await dispatch('/api/mobile/v1/uploads', { method: 'POST', headers: mobileHeaders, body: JSON.stringify(discardedInput) })).status, 200);
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await dispatch(`/api/mobile/v1/memos/${discardedID}/discard`, { method: 'POST', headers: mobileHeaders })).status, 200);
  }
  assert.equal((await dispatch(`/api/mobile/v1/memos/${discardedID}`, { headers: mobileHeaders })).status, 404);
  assert.equal((await dispatch('/api/mobile/v1/uploads', { method: 'POST', headers: mobileHeaders, body: JSON.stringify(discardedInput) })).status, 404);
  // The shared atomic predicate protects a memo that already finished processing.
  assert.equal((await dispatch(`/api/mobile/v1/memos/${nativeID}/discard`, { method: 'POST', headers: mobileHeaders })).status, 200);
  assert.equal((await dispatch(`/api/mobile/v1/memos/${nativeID}`, { headers: mobileHeaders })).status, 200);
  assert.equal((await dispatch('/api/mobile/v1/logout', { method: 'POST', headers: mobileHeaders })).status, 200);
  assert.equal((await dispatch('/api/mobile/v1/session', { headers: mobileHeaders })).status, 401);
  const deletion = (fields, headers = mobileHeaders) => dispatch('/api/mobile/v1/delete-account', {
    method: 'POST', headers, body: JSON.stringify(fields),
  });
  const closureID = crypto.randomUUID();
  const confirmation = { password: 'synthetic-password', requestId: closureID };
  const receipt = async (owner, id = closureID) => {
    const response = await dispatch('/api/mobile/v1/deletion-receipt', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ owner, requestId: id }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).confirmed;
  };
  assert.equal((await deletion(confirmation)).status, 401);
  assert.equal((await dispatch('/api/mobile/v1/login', {
    method: 'POST', headers: mobileHeaders,
    body: JSON.stringify({ email: 'test@example.invalid', password: confirmation.password }),
  })).status, 200);
  assert.equal((await deletion(confirmation, { ...mobileHeaders, origin: base })).status, 403);
  assert.equal((await deletion({ ...confirmation, ownerId: 'bob' })).status, 400);
  assert.equal((await deletion({ password: 'wrong-password' })).status, 400);
  const nativeKey = db.prepare('SELECT audio_key FROM memos WHERE id=?').get(nativeID).audio_key;
  assert.ok(objects.has(nativeKey));
  db.prepare("INSERT INTO memos(id,owner_id,created_at,updated_at,status,audio_key) VALUES ('other','bob','','','ready','other-key')").run();
  assert(plan());
  db.prepare("INSERT INTO memo_actions(id,memo_id,kind,content,created_at) VALUES ('draft',?,'todo','private','')").run(nativeID);
  const priorShare = randomUUID();
  db.prepare("UPDATE memos SET share_token=? WHERE id=?").run(priorShare, nativeID);
  // Same packaged worker, synthetic account and both access surfaces. The
  // restriction is persisted before any later cloud/model/storage call.
  const ageRestriction = await dispatch('/api/mobile/v1/age-access', {method:'POST', headers:mobileHeaders, body:JSON.stringify({band:'13-15'})});
  assert.equal(ageRestriction.status, 200);
  assert.deepEqual(await ageRestriction.json(), {restricted:true});
  assert.equal((await rpc('auth.me')).data.cloudRestricted, true);
  assert.equal((await dispatch('/api/mobile/v1/session',{headers:mobileHeaders})).status,200);
  assert.equal((await rpc('memos.list')).status,403);
  assert.equal((await dispatch('/api/mobile/v1/memos',{headers:mobileHeaders})).status,403);
  assert.equal((await dispatch('/api/mobile/v1/plan',{headers:mobileHeaders})).status,403);
  assert.equal((await dispatch('/api/mobile/v1/speech',{method:'POST',headers:mobileHeaders,body:JSON.stringify({text:'synthetic'})})).status,403);
  assert.equal((await dispatch('/api/live',{method:'POST',headers:{cookie,origin:base,'x-voice-memo':'1','content-type':'application/json'},body:JSON.stringify({sdp:'v=0 synthetic offer with audio'})})).status,401);
  assert.equal((await dispatch('/share/'+priorShare)).status,404);
  assert.equal((await dispatch('/api/mobile/v1/age-access',{method:'POST',headers:mobileHeaders,body:JSON.stringify({band:'adult'})})).status,400);
  assert.equal((await deletion(confirmation)).status, 502);
  assert.equal(db.prepare("SELECT band FROM account_age_access WHERE owner_id='alice'").get().band,'13-15');
  assert.equal(await receipt('alice'), false);
  assert.equal(db.prepare("SELECT id FROM memos WHERE owner_id='alice'").get(), undefined);
  assert.equal(plan(),undefined);
  assert.equal(db.prepare("SELECT id FROM memo_actions WHERE id='draft'").get(), undefined);
  assert.equal(db.prepare("SELECT owner_id FROM daily_digests WHERE owner_id='alice'").get(), undefined);
  assert.equal(db.prepare("SELECT owner_id FROM memos WHERE id='other'").get().owner_id, 'bob');
  assert.throws(() => db.prepare("INSERT INTO daily_digests VALUES ('alice','today','hash','late')").run(), /being removed/);
  assert.throws(() => db.prepare("INSERT INTO memos(id,owner_id,created_at,updated_at,status,audio_key) VALUES ('late','alice','','','uploading','key')").run(), /being removed/);
  rejectClosure = false;
  // Discard the original response. A fresh client has no session.
  await deletion(confirmation);
  assert.equal(receiptWrites, 2);
  assert.equal(await receipt('alice'), true);
  assert.equal(db.prepare("SELECT band FROM account_age_access WHERE owner_id='alice'").get(),undefined);
  assert.equal(await receipt('bob'), false);
  assert.equal(await receipt('alice', crypto.randomUUID()), false);
  assert.equal((await dispatch('/api/mobile/v1/session', { headers: mobileHeaders })).status, 401);
  storageOffline = true;
  assert.equal((await dispatch('/api/story/advance', { method:'POST', headers:{authorization:'Bearer synthetic-jobs'} })).status, 503);
  storageOffline = false;
  db.exec('UPDATE account_audio_cleanup SET due_at=0');
  await advance();
  assert.equal(objects.has(nativeKey), false);
  objects.set(nativeKey, new Uint8Array(8)); // late signed upload
  db.exec('UPDATE account_audio_cleanup SET due_at=0, final_at=0');
  db.exec('UPDATE account_deletions SET requested_at=0');
  await advance();
  assert.equal(objects.has(nativeKey), false);
  assert.equal(db.prepare('SELECT audio_key FROM account_audio_cleanup WHERE audio_key=?').get(nativeKey), undefined);
  assert.equal(db.prepare("SELECT owner_id FROM account_deletions WHERE owner_id='alice'").get(), undefined);
  assert.equal(await receipt('alice'), true);
  db.exec('UPDATE account_deletion_receipts SET confirmed_at=0');
  await advance();
  assert.equal(await receipt('alice'), false);
  console.log('Packaged workerd integration passed: age-aware web/mobile restrictions, account deletion and storage retry, private avatar creation, reuse and deletion, story planning, reference permissions, generation, replacement, cancellation, export, byte ranges, expiry, revocation, rollback and cleanup, mobile login/upload/transcript/owner-scoped Ask/rewind/speech/audio/discard/logout, static assets/routes, existing session and all auth actions, upload/process/list/search, old/new ranged audio, drafts/reminders/email, revoked sharing, cited Ask, cached digest, direct question upload, speech and deletion. All external providers were synthetic; no real email, account or data was changed.');
} finally { await mf.dispose(); db.close(); }
