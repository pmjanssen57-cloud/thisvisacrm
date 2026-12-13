/* Restore incomplete, never-issued authoring state without refilling deliberate empty lists. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.THIS_AGREEMENT_DRAFT_STATE=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
  const copy=value=>JSON.parse(JSON.stringify(value));
  const lists=['sections','scope','professionalFees','governmentFees','signatories'];
  const objects=['client','template','compliance'];
  function read(value){
    if(typeof value==='string')value=JSON.parse(value);
    if(!object(value))return {};
    // Some early exported drafts wrapped the actual authoring state.
    if(object(value.state)&&!Array.isArray(value.sections)&&Array.isArray(value.state.sections))value=value.state;
    return copy(value);
  }
  function missing(value){return [...lists.filter(key=>!Array.isArray(value[key])),...objects.filter(key=>!object(value[key]))];}
  function hasAuthoringContent(value){const saved=read(value);return lists.some(key=>Array.isArray(saved[key]))||['client','template'].some(key=>object(saved[key])&&Object.keys(saved[key]).length>0);}
  function protectedRecord(value={},record={}){
    return !['Draft','Ready'].includes(record.status||value.status||'Draft')||Boolean(record.issuedAt||record.issued_at||record.acceptedAt||record.accepted_at||value.sentAt||value.issuedAt||value.issued_at||value.acceptedAt||value.accepted_at||value.acceptedBy||(object(record.manualStatus)&&Object.keys(record.manualStatus).length)||(object(record.manual_status)&&Object.keys(record.manual_status).length))||(Array.isArray(value.signatories)?value.signatories:[]).some(s=>s&&(s.acceptedAt||s.signatureData||['Sent','Viewed','Partially signed','Accepted'].includes(s.status)));
  }
  function restore(value,baseline,record={}){
    const saved=read(value),fields=missing(saved);
    if(!fields.length)return saved;
    if(protectedRecord(saved,record))throw new Error('This historical agreement has incomplete saved content. It must be reviewed before a new draft is prepared.');
    const next={...copy(baseline),...saved};
    for(const key of objects)next[key]={...copy(baseline[key]||{}),...(object(saved[key])?saved[key]:{})};
    for(const key of lists)next[key]=Array.isArray(saved[key])?copy(saved[key]):copy(baseline[key]||[]);
    const originalFields={};
    for(const key of fields)if(saved[key]!==undefined)originalFields[key]=copy(saved[key]);
    next.feeConfirmed=false;next.clientChecked=false;
    next.draftRecoveryV1829={version:1,fields,originalFields};
    return next;
  }
  function forStorage(value,status,advisers,upgrade){
    // The CRM creates new records with {}. Adding status alone made that empty
    // shell look like a complete saved draft on the next Studio open.
    if(!Array.isArray(value?.sections)||!value.sections.length)return copy(value||{});
    return upgrade({...value,status},advisers);
  }
  return {read,missing,hasAuthoringContent,protectedRecord,restore,forStorage};
});
