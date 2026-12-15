import React, {useState} from 'react';
import {FileCheck2,Search,SlidersHorizontal,RefreshCw,X,Clock,CheckCircle2} from 'lucide-react';
import {AGREEMENT_VIEWS,AGREEMENT_STATUSES,agreementViewCounts,agreementAgeLabel,canContinueAgreement,signingProgress} from '../agreement-register.mjs';
import './agreement-register.css';

export function AgreementRegister({rows,allRows,view,onView,query,onQuery,source,onSource,adviser,onAdviser,status,onStatus,year,onYear,sort,onSort,filtersOpen,onFiltersOpen,onClear,columns={},onOpen,onDetails,refreshing,onRefresh,syncError,syncedAt,savedViews}){
  const counts=agreementViewCounts(allRows),current=AGREEMENT_VIEWS.find(v=>v.id===view)||AGREEMENT_VIEWS[0];
  const owners=[...new Map(allRows.filter(r=>r.adviserId).map(r=>[r.adviserId,r.adviserName])).entries()].sort((a,b)=>a[1].localeCompare(b[1]));
  const years=[...new Set(allRows.map(r=>r.activityDate?new Date(r.activityDate):null).filter(d=>d&&!Number.isNaN(d.getTime())).map(d=>new Intl.DateTimeFormat('en-NZ',{timeZone:'Pacific/Auckland',year:'numeric'}).format(d)))].sort().reverse();
  const narrowed=Boolean(query.trim()||source!=='all'||adviser!=='all'||status!=='all'||year!=='all');
  const availableStatuses=AGREEMENT_STATUSES.filter(s=>view==='all'||allRows.some(r=>r.phase===view&&(r.record.status||'Draft')===s));
  const grid=['minmax(240px,2.2fr)',...(columns.status!==false?['minmax(155px,1.25fr)']:[]),...(columns.adviser!==false?['minmax(115px,.9fr)']:[]),...(columns.updated!==false?['minmax(100px,.8fr)']:[]),'160px'].join(' ');
  return <section className="agreement-register" aria-label="Agreement register">
    <div className="ar-views" role="group" aria-label="Agreement status views">{AGREEMENT_VIEWS.map(v=><button key={v.id} type="button" aria-pressed={view===v.id} className={view===v.id?'active':''} onClick={()=>onView(v.id)}><span>{v.title}</span><strong>{counts[v.id]}</strong></button>)}</div>
    <div className="ar-heading"><div><h2>{current.title}</h2><p>{current.description}</p></div><button className="btn ghost" type="button" onClick={onRefresh} disabled={refreshing}><RefreshCw size={15}/>{refreshing?'Refreshing…':'Refresh status'}</button></div>
    {syncError&&<p className="ar-sync-error" role="alert">{syncError}</p>}
    <div className="ar-search-row">
      <label className="ar-search"><Search size={17}/><input aria-label="Search agreements" value={query} onChange={e=>onQuery(e.target.value)} placeholder="Find a name, email, title or matter reference"/>{query&&<button type="button" aria-label="Clear search" onClick={()=>onQuery('')}><X size={15}/></button>}</label>
      <label className="ar-filter ar-adviser"><span>Adviser</span><select value={adviser} onChange={e=>onAdviser(e.target.value)}><option value="all">All advisers</option><option value="unassigned">Unassigned</option>{owners.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
      <label className="ar-filter ar-sort"><span>Sort by</span><select value={sort} onChange={e=>onSort(e.target.value)}><option value="activity">Most recent activity</option><option value="oldest">Oldest created first</option><option value="name">Client name</option>{['waiting','all'].includes(view)&&<option value="waiting">Oldest sent first</option>}</select></label>
      <button type="button" className={`btn ghost ar-more ${filtersOpen?'active':''}`} aria-expanded={filtersOpen} aria-controls="agreement-register-filters" onClick={()=>onFiltersOpen(!filtersOpen)}><SlidersHorizontal size={15}/>Filters{[source,status,year].filter(x=>x!=='all').length>0&&<span>{[source,status,year].filter(x=>x!=='all').length}</span>}</button>
    </div>
    {filtersOpen&&<div className="ar-extra-filters" id="agreement-register-filters">
      <label className="ar-filter"><span>Status</span><select value={status} onChange={e=>onStatus(e.target.value)}><option value="all">All statuses in this view</option>{availableStatuses.map(s=><option key={s} value={s}>{s}</option>)}</select></label>
      <label className="ar-filter"><span>Source</span><select value={source} onChange={e=>onSource(e.target.value)}><option value="all">All sources</option><option value="client">Client record</option><option value="intake">Intake form</option><option value="standalone">Standalone</option></select></label>
      <label className="ar-filter"><span>Activity year</span><select value={year} onChange={e=>onYear(e.target.value)}><option value="all">All years</option>{years.map(y=><option key={y} value={y}>{y}</option>)}</select></label>
      {savedViews}
    </div>}
    <div className="ar-results-line" aria-live="polite"><span>{rows.length} of {counts[view]} {view==='all'?'agreements':'in this view'}{narrowed?' · filters applied':''}</span>{narrowed&&<button type="button" onClick={onClear}>Clear filters</button>}{syncedAt&&<small>Refreshed {new Intl.DateTimeFormat('en-NZ',{timeZone:'Pacific/Auckland',hour:'numeric',minute:'2-digit'}).format(new Date(syncedAt))}</small>}</div>
    <div className="ar-table" style={{'--ar-columns':grid}}>
      <div className="ar-table-head" aria-hidden="true"><span>Client / agreement</span>{columns.status!==false&&<span>Status / progress</span>}{columns.adviser!==false&&<span>Adviser</span>}{columns.updated!==false&&<span>{view==='completed'?'Completed / updated':'Last activity'}</span>}<span>Actions</span></div>
      {rows.map(row=>{
        const item=row.record,progress=signingProgress(item),age=agreementAgeLabel(item),continueDraft=canContinueAgreement(item);
        return <article className="ar-record" key={row.id} aria-label={`${row.subject} — ${item.status||'Draft'}`}>
          <div className="ar-client"><span className="ar-file-icon"><FileCheck2 size={19}/></span><div><button type="button" className="ar-client-name" onClick={e=>onDetails(item,e)}>{row.subject}</button>{row.titleDetail&&<span className="ar-title-detail" title={item.title}>{row.titleDetail}</span>}<span className="ar-type">{row.type}</span>{row.email&&<small>{row.email}</small>}{columns.source!==false&&<span className="ar-source">{row.sourceLabel}</span>}</div></div>
          {columns.status!==false&&<div className="ar-progress" data-label="Status"><span className={`ar-status ar-status-${row.phase}`}>{item.status==='Accepted'?<CheckCircle2 size={13}/>:row.phase==='waiting'?<Clock size={13}/>:null}{item.status||'Draft'}</span><small>{row.phase==='waiting'?(progress?.text||'Check signing details'):row.phase==='drafts'?(item.status==='Ready'?'Ready for final review':'Continue preparing'):item.status==='Completed externally'?'Manual completion recorded':row.phase==='closed'?'Retained in history':''}</small>{age&&<small className="ar-waiting-age">{age}</small>}</div>}
          {columns.adviser!==false&&<span className="ar-owner" data-label="Adviser">{row.adviserName}</span>}
          {columns.updated!==false&&<time className="ar-date" dateTime={row.activityDate||undefined} data-label="Last activity">{displayDate(row.activityDate)}</time>}
          <div className="ar-row-actions"><button className="btn dark studio-record-trigger" type="button" onClick={e=>onOpen(item,e)} aria-label={`${continueDraft?'Continue draft':'Open agreement'} for ${row.subject}`}>{continueDraft?'Continue draft':'Open'}</button><button className="btn ghost" type="button" onClick={e=>onDetails(item,e)} aria-label={`Details for ${row.subject}`}>Details</button></div>
        </article>;
      })}
      {!rows.length&&<div className="ar-empty"><FileCheck2 size={30}/><h3>{narrowed?'No agreements match these filters':`No ${current.title.toLowerCase()} here`}</h3><p>{narrowed?'Clear the filters or search across all agreements.':view==='drafts'?'Create a new agreement, or find an existing record in another view.':'Choose another view to see the rest of your agreements.'}</p><div>{narrowed&&<button className="btn ghost" type="button" onClick={onClear}>Clear filters</button>}{view!=='all'&&<button className="btn dark" type="button" onClick={()=>onView('all')}>Search all agreements</button>}</div></div>}
    </div>
  </section>;
}
export function displayDate(value,includeTime=false){
  if(!value||Number.isNaN(Date.parse(value)))return 'Not recorded';
  return new Intl.DateTimeFormat('en-NZ',{timeZone:'Pacific/Auckland',day:'numeric',month:'short',year:'numeric',...(includeTime?{hour:'numeric',minute:'2-digit'}:{})}).format(new Date(value));
}

export function AgreementSavedViews({views=[],onApply,onSave,onDelete}){
  const [selected,setSelected]=useState(''),[naming,setNaming]=useState(false),[name,setName]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function save(event){
    event.preventDefault();if(!name.trim()||!onSave)return;
    setBusy(true);setError('');
    try{const id=`view-agreements-${crypto.randomUUID()}`;const result=await onSave({id,name:name.trim()});if(result===null)throw new Error('The view could not be saved. Check your adviser account and try again.');setSelected(id);setName('');setNaming(false);}
    catch(e){setError(e.message||'Could not save this view.');}finally{setBusy(false);}
  }
  return <div className="ar-saved-views">
    <div className="ar-saved-controls"><select aria-label="Saved agreement views" value={selected} onChange={e=>{setSelected(e.target.value);const view=views.find(v=>v.id===e.target.value);if(view)onApply?.(view);}}><option value="">Saved views</option>{views.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select>
      {selected&&<button className="btn mini ghost" type="button" onClick={()=>{const view=views.find(v=>v.id===selected);if(view)onApply?.(view);}}>Load view</button>}
      <button className="btn mini ghost" type="button" onClick={()=>{setNaming(true);setError('');}} disabled={!onSave||busy}>Save view</button>
      {selected&&onDelete&&<button className="btn mini ghost" type="button" onClick={async()=>{setBusy(true);setError('');try{await onDelete(selected);setSelected('');}catch(e){setError(e.message||'Could not remove the saved view.');}finally{setBusy(false);}}} disabled={busy}>Remove saved view</button>}
    </div>
    {naming&&<form className="ar-view-name" onSubmit={save}><label className="ar-filter"><span>View name</span><input autoFocus value={name} onChange={e=>setName(e.target.value)} maxLength={100} placeholder="e.g. My ready agreements"/></label><button className="btn mini dark" type="submit" disabled={busy||!name.trim()}>{busy?'Saving…':'Save current view'}</button><button className="btn mini ghost" type="button" disabled={busy} onClick={()=>setNaming(false)}>Cancel</button></form>}
    {error&&<p role="alert" className="error-text">{error}</p>}
  </div>;
}
