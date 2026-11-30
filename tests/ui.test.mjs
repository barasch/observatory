import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {encode,emptyFeedback,encryptCredential} from '../site_src/feedback-core.js';

const html=readFileSync(new URL('../site/index.html',import.meta.url),'utf8');
const fixture=`<article class="source-tile" data-tile="test-item" data-category="law" data-swipe-action="">
  <script type="application/json" class="item-metadata">{"id":"test-item","edition_date":"2026-11-29","title":"Test item","publisher":"Test source","published":"2026-11-28","summary":"A sufficiently useful public summary.","source_url":"https://example.com/page","document_url":"https://example.com/document","category":"law","source_type":"Report","geography":"United States","tags":["law"]}</script>
  <div class="tile-body"><p class="tile-meta">Test source · 2026-11-28</p><h3>Test item</h3><div class="tile-expanded" id="detail-test-item" hidden><p class="tile-summary">A sufficiently useful public summary.</p><p class="source-links"><a href="https://example.com/document">Original document</a></p></div></div>
  <div class="tile-controls"><button type="button" class="tile-toggle" data-expand aria-expanded="false" aria-controls="detail-test-item">+</button><span class="private-controls" hidden><button type="button" data-bookmark aria-pressed="false">Bookmark</button><button type="button" data-feedback aria-pressed="false">Feedback</button><button type="button" data-dismiss aria-pressed="false">Dismiss</button></span>
  <form class="feedback-editor" hidden><fieldset><legend>Feedback</legend><button type="button" data-feedback-choice="up" aria-pressed="false">More like this</button><button type="button" data-feedback-choice="down" aria-pressed="false">Fewer like this</button></fieldset><label>Optional explanation<textarea></textarea></label><button type="submit">Save</button><button type="button" data-delete-feedback>Delete feedback</button><button type="button" data-cancel-feedback>Cancel</button></form></div>
</article>`;
const until=async check=>{const start=Date.now();while(!check()){if(Date.now()-start>4000)throw new Error('Timed out');await new Promise(r=>setTimeout(r,10));}};
const pointer=(window,target,type,properties)=>{
  const event=new window.Event(type,{bubbles:true,cancelable:true});
  for(const [key,value] of Object.entries(properties))Object.defineProperty(event,key,{value});
  target.dispatchEvent(event);
};

test('collapsed tiles, private controls, swipe actions and history remain independent and private',async()=>{
  const original=globalThis.fetch,passphrase='a sufficiently long unique passphrase';
  const record=await encryptCredential('test-token',passphrase,'barasch/observatory-private');
  const files=new Map([['barasch/observatory/feedback-auth.json',{sha:'one',value:record}],['barasch/observatory-private/feedback.json',{sha:'two',value:emptyFeedback()}]]);
  let rejectWrite=false;const writes=[];
  globalThis.fetch=async(url,options={})=>{
    const [,repo,path]=new URL(url).pathname.match(/^\/repos\/([^/]+\/[^/]+)(?:\/contents\/(.+))?$/);
    if(!path)return new Response(JSON.stringify({private:true,visibility:'private',permissions:{push:true}}));
    if(options.method==='PUT'){
      if(rejectWrite)return new Response('{}',{status:503});
      const data=JSON.parse(options.body),value=JSON.parse(Buffer.from(data.content,'base64').toString());
      files.set(repo+'/'+path,{value,sha:'next'});writes.push(repo+'/'+path);
      return new Response(JSON.stringify({content:{sha:'next'}}));
    }
    const file=files.get(repo+'/'+path);
    return file?new Response(JSON.stringify({sha:file.sha,content:encode(JSON.stringify(file.value))})):new Response('{}',{status:404});
  };
  const dom=new JSDOM(html,{url:'https://barasch.github.io/observatory/'});
  for(const name of ['window','document','location'])globalThis[name]=dom.window[name];
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'));};
  document.querySelector('[data-topic="law"] .tile-grid').innerHTML=fixture;
  try {
    await import('../site_src/edition.js?ui-v2');
    const tile=document.querySelector('[data-tile="test-item"]'),expanded=tile.querySelector('.tile-expanded');
    assert.equal(expanded.hidden,true);
    assert.equal(tile.querySelector('.private-controls').hidden,true);
    tile.querySelector('h3').click();assert.equal(expanded.hidden,false);
    tile.querySelector('.tile-body').click();assert.equal(expanded.hidden,false);
    tile.querySelector('[data-expand]').click();assert.equal(expanded.hidden,true);

    document.querySelector('#unlock').click();
    await until(()=>!document.querySelector('#unlock-form button').disabled);
    document.querySelector('#unlock-passphrase').value=passphrase;
    document.querySelector('#unlock-form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
    await until(()=>!document.querySelector('#lock').hidden);
    assert.equal(tile.querySelector('.private-controls').hidden,false);
    assert.equal(document.querySelector('#history-nav').hidden,false);

    tile.getBoundingClientRect=()=>({width:300});
    pointer(window,tile,'pointerdown',{pointerId:1,pointerType:'touch',clientX:100,clientY:10});
    pointer(window,tile,'pointermove',{pointerId:1,pointerType:'touch',clientX:185,clientY:12});
    pointer(window,tile,'pointerup',{pointerId:1,pointerType:'touch',clientX:185,clientY:12});
    await until(()=>files.get('barasch/observatory-private/feedback.json').value.items['test-item']?.bookmarked===true);
    let saved=files.get('barasch/observatory-private/feedback.json').value.items['test-item'];
    assert.equal(saved.dismissed,true);
    assert.equal(tile.parentNode.id,'dismissed-tiles');

    document.querySelector('#history-toggle').click();document.querySelector('[data-open-history="bookmarks"]').click();
    assert.equal(document.querySelector('[data-history-view="bookmarks"]').hidden,false);
    assert.ok(document.querySelector('[data-history-list="bookmarks"] [data-tile="test-item"]'));
    document.querySelector('[data-history-list="bookmarks"] [data-remove-bookmark]').click();
    await until(()=>files.get('barasch/observatory-private/feedback.json').value.items['test-item']?.bookmarked===false);
    saved=files.get('barasch/observatory-private/feedback.json').value.items['test-item'];assert.equal(saved.dismissed,true);
    document.querySelector('[data-show-edition]').click();tile.querySelector('[data-dismiss]').click();
    await until(()=>tile.closest('[data-topic]'));

    pointer(window,tile,'pointerdown',{pointerId:2,pointerType:'touch',clientX:190,clientY:10});
    pointer(window,tile,'pointermove',{pointerId:2,pointerType:'touch',clientX:105,clientY:12});
    pointer(window,tile,'pointerup',{pointerId:2,pointerType:'touch',clientX:105,clientY:12});
    await until(()=>tile.parentNode.id==='dismissed-tiles');
    assert.equal(files.get('barasch/observatory-private/feedback.json').value.items['test-item'].bookmarked,false);
    tile.querySelector('[data-dismiss]').click();await until(()=>tile.closest('[data-topic]'));

    tile.querySelector('[data-feedback]').click();
    tile.querySelector('[data-feedback-choice="up"]').click();tile.querySelector('textarea').value='Specific reasoning';
    tile.querySelector('.feedback-editor').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
    await until(()=>files.get('barasch/observatory-private/feedback.json').value.items['test-item']?.vote==='up');
    document.querySelector('#history-toggle').click();document.querySelector('[data-open-history="feedback"]').click();
    const history=document.querySelector('[data-history-list="feedback"] [data-tile="test-item"]');assert.ok(history);
    history.querySelector('[data-feedback]').click();history.querySelector('[data-feedback-choice="down"]').click();history.querySelector('textarea').value='Revised reason';
    history.querySelector('.feedback-editor').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
    await until(()=>files.get('barasch/observatory-private/feedback.json').value.items['test-item']?.vote==='down');
    assert.equal(files.get('barasch/observatory-private/feedback.json').value.items['test-item'].explanation,'Revised reason');
    document.querySelector('[data-history-list="feedback"] [data-delete-history-feedback]').click();
    await until(()=>!files.get('barasch/observatory-private/feedback.json').value.items['test-item']);

    document.querySelector('[data-show-edition]').click();rejectWrite=true;tile.querySelector('[data-feedback]').click();tile.querySelector('[data-feedback-choice="down"]').click();
    tile.querySelector('.feedback-editor').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
    await until(()=>document.querySelector('#feedback-status').classList.contains('error'));
    assert.ok(writes.every(path=>path.startsWith('barasch/observatory-private/')));
    assert.equal(window.localStorage.length,0);assert.equal(window.sessionStorage.length,0);
  }finally{globalThis.fetch=original;dom.window.close();}
});
