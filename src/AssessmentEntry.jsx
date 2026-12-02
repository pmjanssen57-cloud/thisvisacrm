import React,{useState} from 'react';

export default function AssessmentEntry({advisers,loading,loadError,onRetry,onVisitor,onDirected,onRestore,onDiscard,hasRecovery,error,resumeLoading}) {
  const [asked,setAsked]=useState(false),[inviter,setInviter]=useState('');
  return <div className="intake-entry">
    <p className="guided-kicker">Your immigration assessment</p>
    <h1>Let’s start in the right place.</h1>
    {resumeLoading ? <p role="status">Loading your saved assessment…</p> : <>
      {hasRecovery && <div className="intake-recovery-banner"><div><strong>You have a saved enquiry or assessment on this device.</strong><span>Keep your answers and continue where you left off.</span></div><div><button className="btn dark" type="button" onClick={onRestore}>Continue saved assessment</button><button className="btn ghost" type="button" onClick={onDiscard}>Start fresh</button></div></div>}
      {error && <div className="error-box" role="alert">{error}</div>}
      {!hasRecovery && <><h2>Has someone from Turner Hopkins asked you to complete this assessment?</h2>
      <div className="intake-entry-options">
        <button type="button" className={`intake-entry-option ${asked?'selected':''}`} aria-pressed={asked} onClick={()=>setAsked(true)}><strong>Yes — I’ve been asked to complete it</strong><span>Continue to the full assessment for our team to review.</span></button>
        <button type="button" className="intake-entry-option" onClick={onVisitor}><strong>No — I’m making an enquiry or exploring my options</strong><span>Start with a short enquiry, then choose whether to provide more detail.</span></button>
      </div>
      {asked && <div className="intake-entry-adviser">
        <label className="field"><span>Which adviser asked you?</span><select value={inviter} onChange={event=>setInviter(event.target.value)}><option value="">Please select</option>{advisers.map(adviser=><option key={adviser.id} value={adviser.id}>{adviser.name}</option>)}<option value="unknown">I’m not sure</option></select></label>
        {loading && <p role="status">Loading current advisers…</p>}
        {loadError && <p role="status">{loadError} <button className="intake-entry-retry" type="button" onClick={onRetry}>Try again</button></p>}
        <p>We’ll record who invited you. You can save your assessment and return to it later.</p>
        <button className="btn dark" type="button" disabled={!inviter} onClick={()=>onDirected(inviter,advisers.find(adviser=>adviser.id===inviter)?.name || 'Not sure')}>Start full assessment</button>
      </div>}</>}
    </>}
  </div>;
}

export function AssessmentEntryTags({payload={}}) {
  if(payload.assessmentEntryMode==='directed')return <><span className="intake-entry-tag directed">{payload.assessmentCompletedAt || payload.initialEnquiryStage==='Further assessment completed'?'Directed assessment — submitted':'Directed assessment — in progress'}</span><span className="intake-entry-tag">{payload.invitedByAdviserId==='unknown'?'Inviting adviser not known':`Invited by ${payload.invitedByAdviserName || 'adviser'}`}</span></>;
  return payload.assessmentEntryMode==='visitor'?<span className="intake-entry-tag">Website enquiry</span>:null;
}
