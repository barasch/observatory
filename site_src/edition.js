import {PUBLIC_REPO,GitHub,encryptCredential,decryptCredential,newPassphrase,emptyFeedback,validateFeedback} from './feedback-core.js?v=20261130';

const $ = selector => document.querySelector(selector);
const PRIVATE_REPO = 'barasch/observatory-private';
const tiles = [...document.querySelectorAll('[data-tile]')];
const homes = new Map(tiles.map(tile=>[tile.dataset.tile,tile.parentNode]));
const dialog = $('#account-dialog');
let session = null, feedback=emptyFeedback(), busy=false, currentView='edition';

function status(message,error=false) {
  const node=$('#feedback-status') || $('#account-status');
  if(!node)return;
  node.hidden=!message;node.textContent=message;node.classList.toggle('error',error);
}
function accountStatus(message) { if($('#account-status'))$('#account-status').textContent=message; }
function setBusy(value) {
  busy=value;
  for (const control of document.querySelectorAll('.tile-controls button, .history-view button, #lock, #preferences, #unlock, #history-toggle, #history-menu button, #account-dialog button, #account-dialog input')) control.disabled=value;
}
function metadataFor(tile) {
  return JSON.parse(tile.querySelector('.item-metadata').textContent);
}
function stateFor(id) { return feedback.items[id] || null; }

function setExpanded(tile,expanded) {
  const detail=tile.querySelector('.tile-expanded');
  const toggle=tile.querySelector('[data-expand]');
  if(!detail || !toggle)return;
  detail.hidden=!expanded;
  tile.classList.toggle('is-expanded',expanded);
  toggle.textContent=expanded?'−':'+';
  toggle.setAttribute('aria-expanded',String(expanded));
  toggle.setAttribute('aria-label',expanded?'Collapse details':'Expand details');
  toggle.title=expanded?'Collapse details':'Expand details';
}

async function saveRecord(id,patch,metadata,success='Saved privately.') {
  if(!session || busy)return false;
  setBusy(true);status('Saving privately…');
  try {
    feedback=await session.api.saveFeedback(session.repo,id,patch,metadata);
    redraw();status(success);return true;
  } catch(error) {
    status(`${error.message} Your change was not saved; please retry.`,true);return false;
  } finally { setBusy(false); }
}

function openFeedbackEditor(tile) {
  const editor=tile.querySelector('.feedback-editor');
  if(!editor || !session)return;
  const state=stateFor(tile.dataset.tile);
  for(const button of editor.querySelectorAll('[data-feedback-choice]')) button.setAttribute('aria-pressed',String(button.dataset.feedbackChoice===state?.vote));
  editor.querySelector('textarea').value=state?.explanation || '';
  editor.hidden=false;
  editor.querySelector('[data-feedback-choice]')?.focus();
}

function bindFeedbackEditor(tile) {
  const editor=tile.querySelector('.feedback-editor');
  if(!editor || editor.dataset.bound)return;
  editor.dataset.bound='true';
  for(const button of editor.querySelectorAll('[data-feedback-choice]')) button.addEventListener('click',()=>{
    for(const choice of editor.querySelectorAll('[data-feedback-choice]')) choice.setAttribute('aria-pressed',String(choice===button));
  });
  editor.querySelector('[data-cancel-feedback]')?.addEventListener('click',()=>editor.hidden=true);
  editor.querySelector('[data-delete-feedback]')?.addEventListener('click',async()=>{
    if(await saveRecord(tile.dataset.tile,{vote:null,explanation:''},metadataFor(tile),'Feedback deleted.'))editor.hidden=true;
  });
  editor.addEventListener('submit',async event=>{
    event.preventDefault();
    const selected=editor.querySelector('[data-feedback-choice][aria-pressed=true]');
    if(!selected){status('Choose More like this or Fewer like this before saving.',true);return;}
    if(await saveRecord(tile.dataset.tile,{vote:selected.dataset.feedbackChoice,explanation:editor.querySelector('textarea').value.trim()},metadataFor(tile),'Feedback saved.'))editor.hidden=true;
  });
}

function bindExpansion(tile) {
  const toggle=tile.querySelector('[data-expand]');
  if(!toggle || tile.dataset.expansionBound)return;
  tile.dataset.expansionBound='true';
  setExpanded(tile,false);
  toggle.addEventListener('click',()=>setExpanded(tile,toggle.getAttribute('aria-expanded')!=='true'));
  tile.addEventListener('click',event=>{
    if(tile.classList.contains('is-expanded'))return;
    if(event.target.closest('a,button,input,textarea,form,label,fieldset,.tile-controls'))return;
    if(window.getSelection()?.toString())return;
    setExpanded(tile,true);
  });
}

function resetSwipe(tile) {
  tile.classList.remove('swiping');tile.style.removeProperty('--swipe-x');tile.dataset.swipeAction='';
}

function bindSwipe(tile) {
  if(tile.dataset.swipeBound)return;
  tile.dataset.swipeBound='true';
  let gesture=null;
  tile.addEventListener('pointerdown',event=>{
    if(!session || !['touch','pen'].includes(event.pointerType))return;
    if(event.target.closest('a,button,input,textarea,form,label,fieldset,.tile-controls,.tile-expanded'))return;
    gesture={id:event.pointerId,x:event.clientX,y:event.clientY,dx:0,cancelled:false};
    tile.setPointerCapture?.(event.pointerId);
    tile.classList.add('swiping');
  });
  tile.addEventListener('pointermove',event=>{
    if(!gesture || gesture.id!==event.pointerId || gesture.cancelled)return;
    const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y;
    if(Math.abs(dy)>12 && Math.abs(dy)>Math.abs(dx)){gesture.cancelled=true;resetSwipe(tile);return;}
    if(Math.abs(dx)<8)return;
    event.preventDefault();gesture.dx=dx;
    const limited=Math.max(-96,Math.min(96,dx));
    tile.style.setProperty('--swipe-x',`${limited}px`);
    tile.dataset.swipeAction=dx<0?'Dismiss':'Bookmark + dismiss';
  },{passive:false});
  const finish=async event=>{
    if(!gesture || gesture.id!==event.pointerId)return;
    const dx=gesture.cancelled?0:gesture.dx;
    const threshold=Math.min(96,Math.max(56,(tile.getBoundingClientRect().width || 300)*.2));
    if(tile.hasPointerCapture?.(event.pointerId))tile.releasePointerCapture(event.pointerId);
    gesture=null;resetSwipe(tile);
    if(dx<=-threshold)await saveRecord(tile.dataset.tile,{dismissed:true},metadataFor(tile),'Dismissed.');
    else if(dx>=threshold && !stateFor(tile.dataset.tile)?.bookmarked)await saveRecord(tile.dataset.tile,{bookmarked:true,dismissed:true},metadataFor(tile),'Bookmarked and dismissed.');
  };
  tile.addEventListener('pointerup',finish);
  tile.addEventListener('pointercancel',event=>{if(gesture?.id===event.pointerId){if(tile.hasPointerCapture?.(event.pointerId))tile.releasePointerCapture(event.pointerId);gesture=null;resetSwipe(tile);}});
}

function bindEditionTile(tile) {
  bindExpansion(tile);bindFeedbackEditor(tile);bindSwipe(tile);
  if(tile.dataset.actionBound)return;
  tile.dataset.actionBound='true';
  tile.querySelector('[data-bookmark]')?.addEventListener('click',async()=>{
    const bookmarked=Boolean(stateFor(tile.dataset.tile)?.bookmarked);
    await saveRecord(tile.dataset.tile,bookmarked?{bookmarked:false}:{bookmarked:true,dismissed:true},metadataFor(tile),bookmarked?'Bookmark removed.':'Bookmarked and dismissed.');
  });
  tile.querySelector('[data-feedback]')?.addEventListener('click',()=>openFeedbackEditor(tile));
  tile.querySelector('[data-dismiss]')?.addEventListener('click',async()=>{
    const restoring=Boolean(stateFor(tile.dataset.tile)?.dismissed);
    const saved=await saveRecord(tile.dataset.tile,{dismissed:!restoring},metadataFor(tile),restoring?'Restored.':'Dismissed.');
    if(saved && !restoring)$('#dismissed-section summary')?.focus();
  });
}

function text(tag,className,value) {
  const node=document.createElement(tag);if(className)node.className=className;if(value)node.textContent=value;return node;
}
function safeUrl(value) { try { const url=new URL(value);return url.protocol==='https:'?url.href:null; } catch{return null;} }

function addHistoryFeedbackEditor(tile) {
  const form=text('form','feedback-editor');form.hidden=true;
  const fieldset=document.createElement('fieldset'),legend=text('legend','', 'Feedback');fieldset.append(legend);
  for(const [value,label] of [['up','More like this'],['down','Fewer like this']]){
    const button=text('button','',label);button.type='button';button.dataset.feedbackChoice=value;button.setAttribute('aria-pressed','false');fieldset.append(button);
  }
  form.append(fieldset);
  const label=text('label','', 'Optional explanation'),textarea=document.createElement('textarea');textarea.maxLength=2000;textarea.rows=2;label.append(textarea);form.append(label);
  const save=text('button','', 'Save');save.type='submit';form.append(save);
  const del=text('button','', 'Delete feedback');del.type='button';del.dataset.deleteFeedback='';form.append(del);
  const cancel=text('button','', 'Cancel');cancel.type='button';cancel.dataset.cancelFeedback='';form.append(cancel);tile.querySelector('.tile-controls').append(form);
}

function historyTile(id,state,kind) {
  const metadata=state.metadata || {},tile=text('article','source-tile history-tile');
  tile.dataset.tile=id;tile.dataset.category=metadata.category || '';
  const record=document.createElement('script');record.type='application/json';record.className='item-metadata';record.textContent=JSON.stringify({id,...metadata});tile.append(record);
  const body=text('div','tile-body'),meta=text('p','tile-meta');
  meta.textContent=[metadata.publisher,metadata.published].filter(Boolean).join(' · ') || 'Saved item';body.append(meta);
  body.append(text('h3','',metadata.title || id));
  const expanded=text('div','tile-expanded');expanded.id=`history-${kind}-${id}`;expanded.hidden=true;
  if(metadata.authors)expanded.append(text('p','tile-authors',metadata.authors));
  if(metadata.summary)expanded.append(text('p','tile-summary',metadata.summary));
  const labels=[metadata.geography,metadata.source_type].filter(Boolean).join(' · ');if(labels)expanded.append(text('p','tile-labels',labels));
  if(metadata.detail)expanded.append(text('p','',metadata.detail));
  if(kind==='feedback'){
    expanded.append(text('p','history-state',`${state.vote==='up'?'More':'Fewer'} like this${state.explanation?`: ${state.explanation}`:''}`));
  }
  const links=text('p','source-links');
  for(const [url,label] of [[metadata.document_url,'Original document ↗'],[metadata.source_url,'Publisher’s page ↗']]){
    const href=safeUrl(url);if(href){const link=text('a','',label);link.href=href;link.target='_blank';link.rel='noopener noreferrer';links.append(link);}
  }
  if(links.children.length)expanded.append(links);body.append(expanded);tile.append(body);
  const controls=text('div','tile-controls'),toggle=text('button','tile-toggle','+');toggle.type='button';toggle.dataset.expand='';toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls',expanded.id);toggle.setAttribute('aria-label','Expand details');controls.append(toggle);
  if(kind==='bookmarks'){
    const remove=text('button','', 'Remove bookmark');remove.type='button';remove.dataset.removeBookmark='';controls.append(remove);
  } else {
    const edit=text('button','', 'Edit feedback');edit.type='button';edit.dataset.feedback='';controls.append(edit);
    const del=text('button','', 'Delete feedback');del.type='button';del.dataset.deleteHistoryFeedback='';controls.append(del);
  }
  tile.append(controls);if(kind==='feedback')addHistoryFeedbackEditor(tile);
  bindExpansion(tile);bindFeedbackEditor(tile);
  tile.querySelector('[data-remove-bookmark]')?.addEventListener('click',()=>saveRecord(id,{bookmarked:false},metadata,'Bookmark removed.'));
  tile.querySelector('[data-feedback]')?.addEventListener('click',()=>openFeedbackEditor(tile));
  tile.querySelector('[data-delete-history-feedback]')?.addEventListener('click',()=>saveRecord(id,{vote:null,explanation:''},metadata,'Feedback deleted.'));
  return tile;
}

function renderHistory() {
  for(const kind of ['bookmarks','feedback']){
    const list=document.querySelector(`[data-history-list="${kind}"]`);if(!list)continue;
    list.replaceChildren();
    const entries=Object.entries(feedback.items).filter(([,state])=>kind==='bookmarks'?state.bookmarked:Boolean(state.vote));
    const field=kind==='bookmarks'?'bookmarked_at':'feedback_updated_at';entries.sort((a,b)=>(b[1][field] || '').localeCompare(a[1][field] || ''));
    for(const [id,state] of entries)list.append(historyTile(id,state,kind));
    list.nextElementSibling.hidden=entries.length>0;
  }
}

function showMainView(name='edition') {
  currentView=name;
  const edition=document.querySelector('[data-edition-view]');if(edition)edition.hidden=name!=='edition';
  for(const view of document.querySelectorAll('[data-history-view]'))view.hidden=view.dataset.historyView!==name;
  closeHistoryMenu();
}
function closeHistoryMenu() {
  const menu=$('#history-menu'),toggle=$('#history-toggle');if(!menu || !toggle)return;menu.hidden=true;toggle.setAttribute('aria-expanded','false');
}

function redraw() {
  document.body.classList.toggle('unlocked',Boolean(session));
  if($('#unlock'))$('#unlock').hidden=Boolean(session);
  if($('#lock'))$('#lock').hidden=!session;
  if($('#preferences'))$('#preferences').hidden=!session;
  if($('#history-nav'))$('#history-nav').hidden=!session || !document.querySelector('[data-edition]');
  for(const tile of tiles) {
    const state=session?stateFor(tile.dataset.tile):null;
    const controls=tile.querySelector('.private-controls');if(controls)controls.hidden=!session;
    const bookmark=tile.querySelector('[data-bookmark]');
    if(bookmark){const label=state?.bookmarked?'Remove bookmark':'Bookmark for later and dismiss';bookmark.setAttribute('aria-pressed',String(Boolean(state?.bookmarked)));bookmark.setAttribute('aria-label',label);bookmark.title=label;}
    const feedbackButton=tile.querySelector('[data-feedback]');if(feedbackButton){const label=state?.vote?'Edit feedback':'Give feedback';feedbackButton.setAttribute('aria-pressed',String(Boolean(state?.vote)));feedbackButton.setAttribute('aria-label',label);feedbackButton.title=label;}
    const dismiss=tile.querySelector('[data-dismiss]');
    if(dismiss){const label=state?.dismissed?'Restore':'Dismiss';dismiss.setAttribute('aria-pressed',String(Boolean(state?.dismissed)));dismiss.setAttribute('aria-label',label);dismiss.title=label;}
    if(!session)tile.querySelector('.feedback-editor').hidden=true;
    const destination=state?.dismissed?$('#dismissed-tiles'):homes.get(tile.dataset.tile);if(destination)destination.append(tile);
  }
  for (const section of document.querySelectorAll('[data-topic]')) {
    const count=section.querySelectorAll(':scope > .tile-grid > [data-tile]').length;
    section.querySelector('.topic-count').textContent=count;
    const empty=section.querySelector('.category-empty');empty.hidden=count>0;empty.textContent=session?'No remaining selections in this category.':'No selections in this edition.';
  }
  const dismissed=$('#dismissed-section');
  if(dismissed){const count=$('#dismissed-tiles').children.length;dismissed.hidden=!session || count===0;$('#dismissed-count').textContent=count;}
  if(session)renderHistory();
  else {for(const list of document.querySelectorAll('[data-history-list]'))list.replaceChildren();if(currentView!=='edition')showMainView('edition');}
}

for(const tile of tiles)bindEditionTile(tile);

function showAccountView(name) {
  for(const view of dialog.querySelectorAll('[data-account-view]')) view.hidden=view.dataset.accountView!==name;
  $('#account-title').textContent={unlock:'Unlock private feedback',setup:'Setup or replace access token',preferences:'Preferences'}[name];accountStatus('');
}
async function openAccount() {
  showAccountView('unlock');dialog.showModal();$('#unlock-passphrase').focus();accountStatus('Checking setup…');setBusy(true);
  try {
    const file=await new GitHub().read(PUBLIC_REPO,'feedback-auth.json',true);showAccountView(file?'unlock':'setup');
    if(!file){$('#setup-passphrase').value=newPassphrase();$('#setup-token').focus();}else $('#unlock-passphrase').focus();
  }catch(error){accountStatus(error.message);}finally{setBusy(false);}
}

$('#unlock')?.addEventListener('click',openAccount);
$('#close-account')?.addEventListener('click',()=>{if(!busy)dialog.close();});
dialog?.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
dialog?.addEventListener('close',()=>{for(const id of ['setup-token','setup-passphrase','unlock-passphrase','preference-notes'])if($('#'+id))$('#'+id).value='';});
$('#show-setup')?.addEventListener('click',()=>{showAccountView('setup');$('#setup-passphrase').value=newPassphrase();});
$('#show-unlock')?.addEventListener('click',()=>showAccountView('unlock'));
$('#generate-passphrase')?.addEventListener('click',()=>$('#setup-passphrase').value=newPassphrase());

$('#unlock-form')?.addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;setBusy(true);accountStatus('Unlocking…');
  try {
    const file=await new GitHub().read(PUBLIC_REPO,'feedback-auth.json');
    const credential=await decryptCredential(file.value,$('#unlock-passphrase').value);
    const api=new GitHub(credential.token);await api.assertPrivate(credential.repo);
    const saved=await api.read(credential.repo,'feedback.json',true);
    feedback=validateFeedback(saved?.value || emptyFeedback());session={api,repo:credential.repo};dialog.close();redraw();status('Private feedback unlocked.');
  }catch(error){accountStatus(error.message);}finally{$('#unlock-passphrase').value='';setBusy(false);}
});

$('#setup-form')?.addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;setBusy(true);accountStatus('Checking repository access…');
  try {
    const api=new GitHub($('#setup-token').value.trim()),repo=PRIVATE_REPO,metadata=await api.assertPrivate(repo);
    if(metadata.default_branch!=='main')throw new Error('Initialize the private repository with a README on a main branch.');
    const publicMetadata=await api.request(PUBLIC_REPO);if(!publicMetadata.permissions?.push)throw new Error('The token also needs Contents: read and write for barasch/observatory.');
    const prior=await api.read(PUBLIC_REPO,'feedback-auth.json',true);if(prior && prior.value.feedback_repository!==repo)throw new Error('Existing feedback uses a different repository. Keep that repository to preserve your feedback.');
    const record=await encryptCredential(api.token,$('#setup-passphrase').value,repo);let file=await api.read(repo,'feedback.json',true);
    if(!file){await api.write(repo,'feedback.json',emptyFeedback(),undefined,'Initialize private Observatory feedback');file=await api.read(repo,'feedback.json');}
    feedback=validateFeedback(file.value);await api.write(PUBLIC_REPO,'feedback-auth.json',record,prior?.sha,'Configure encrypted Observatory access');
    session={api,repo};dialog.close();redraw();status('Private feedback is ready. Connect this private repository to ChatGPT before starting the nightly task.');
  }catch(error){accountStatus(error.message);}finally{$('#setup-token').value='';setBusy(false);}
});

$('#history-toggle')?.addEventListener('click',()=>{const menu=$('#history-menu'),opening=menu.hidden;menu.hidden=!opening;$('#history-toggle').setAttribute('aria-expanded',String(opening));if(opening)menu.querySelector('[role=menuitem]')?.focus();});
for(const button of document.querySelectorAll('[data-open-history]'))button.addEventListener('click',()=>{if(session){renderHistory();showMainView(button.dataset.openHistory);}});
for(const button of document.querySelectorAll('[data-show-edition]'))button.addEventListener('click',()=>showMainView('edition'));
document.addEventListener('click',event=>{if(!event.target.closest('#history-nav'))closeHistoryMenu();});
document.addEventListener('keydown',event=>{
  const menu=$('#history-menu');
  if(event.key==='Escape' && menu && !menu.hidden){closeHistoryMenu();$('#history-toggle')?.focus();}
  if(!menu || menu.hidden || !['ArrowDown','ArrowUp'].includes(event.key))return;
  const items=[...menu.querySelectorAll('[role=menuitem]')];if(!items.length)return;
  event.preventDefault();const current=items.indexOf(document.activeElement),step=event.key==='ArrowDown'?1:-1;
  items[(current+step+items.length)%items.length].focus();
});

$('#lock')?.addEventListener('click',()=>{if(busy)return;session=null;feedback=emptyFeedback();showMainView('edition');redraw();status('');location.reload();});
$('#preferences')?.addEventListener('click',async()=>{
  if(!session || busy)return;showAccountView('preferences');dialog.showModal();setBusy(true);accountStatus('Loading private preferences…');
  try {await session.api.assertPrivate(session.repo);const file=await session.api.read(session.repo,'preferences.json',true);$('#preference-notes').value=file?.value?.selection_notes || '';$('#preferences-form').dataset.sha=file?.sha || '';accountStatus('');}
  catch(error){accountStatus(error.message);}finally{setBusy(false);}
});
$('#preferences-form')?.addEventListener('submit',async event=>{
  event.preventDefault();if(!session || busy)return;setBusy(true);accountStatus('Saving privately…');
  try {await session.api.assertPrivate(session.repo);await session.api.write(session.repo,'preferences.json',{schema_version:1,selection_notes:$('#preference-notes').value.trim(),updated_at:new Date().toISOString()},$('#preferences-form').dataset.sha || undefined,'Save private Observatory preferences');dialog.close();status('Preferences saved privately.');}
  catch(error){accountStatus([409,422].includes(error.status)?'Preferences changed on another device. Copy your text, reopen Preferences, and reconcile the changes.':error.message);}
  finally{setBusy(false);}
});

window.addEventListener('beforeunload',event=>{if(busy){event.preventDefault();event.returnValue='';}});
redraw();
