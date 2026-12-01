import React from 'react';

export function IntakeJourneyProgress({stage=1}) {
  return <ol className="intake-journey-progress" aria-label="Your enquiry and assessment">
    <li className={stage===1?'current':'received'} aria-current={stage===1?'step':undefined}><span aria-hidden="true">{stage===1?'1':'✓'}</span><div><strong>{stage===1?'Your enquiry':'Enquiry received'}</strong><small>Your details and immigration goal</small></div></li>
    <li className={stage===2?'current':''} aria-current={stage===2?'step':undefined}><span aria-hidden="true">2</span><div><strong>Your assessment</strong><small>Help us understand your circumstances</small></div></li>
  </ol>;
}

export default function InitialEnquiry({form,setField,goals,countries,submitting,error,onSubmit,onRestore,onDiscard,hasRecovery,resumeLoading}) {
  const field=(name,label,options={}) => <label className="field"><span>{label}{options.required?' *':''}</span><input {...options} name={name} value={form[name]||''} onChange={event=>setField(name,event.target.value)}/></label>;
  const select=(name,label,options,required=false) => <label className="field"><span>{label}{required?' *':''}</span><select name={name} value={form[name]||''} required={required} onChange={event=>setField(name,event.target.value)}><option value="">Please select</option>{options.map(option=><option key={option} value={option}>{option}</option>)}</select></label>;
  return <div className="intake-first-contact">
    <IntakeJourneyProgress stage={1}/>
    <p className="guided-kicker">Start your immigration assessment</p>
    <h1>How can we help?</h1>
    <p className="intake-first-intro">Tell us the basics, then complete your assessment to help our advisers understand your circumstances and prepare a useful response.</p>
    <div className="intake-first-reassurance"><span>No documents needed to start</span><span>Save and return when you need to</span></div>
    {hasRecovery && <div className="intake-recovery-banner"><div><strong>You have a saved enquiry or assessment on this device.</strong><span>You can pick up where you left off.</span></div><div><button type="button" className="btn ghost" onClick={onDiscard}>Start fresh</button><button type="button" className="btn dark" onClick={onRestore}>Continue saved enquiry</button></div></div>}
    {resumeLoading ? <p role="status">Loading your saved enquiry…</p> : <form onSubmit={onSubmit} className="intake-form public-standard-form intake-first-form">
      {error && <div className="error-box" role="alert">{error}</div>}
      <fieldset disabled={submitting}>
        <legend>Your contact details</legend>
        <div className="form-grid">
          {field('firstName','First name',{required:true,autoComplete:'given-name'})}
          {field('lastName','Last name',{required:true,autoComplete:'family-name'})}
          {field('email','Email',{required:true,type:'email',autoComplete:'email',inputMode:'email'})}
          {field('phone','Phone (optional)',{type:'tel',autoComplete:'tel'})}
          {select('currentLocation','Current country / location',countries)}
          {select('citizenship','Country of citizenship',countries)}
        </div>
      </fieldset>
      <fieldset disabled={submitting}>
        <legend>Your enquiry</legend>
        <div className="form-grid">
          {select('targetPathway','What would you like help with?',goals.map(goal=>goal.value),true)}
          {select('isInNewZealand','Are you currently in New Zealand?',['Yes','No'])}
          {form.isInNewZealand==='Yes' && <>{field('currentVisaType','Current visa type (if known)')}{field('currentVisaExpiry','Visa expiry (if known)',{type:'date'})}</>}
          {select('urgency','Is your enquiry urgent?',['Standard','Urgent'])}
          {form.urgency==='Urgent' && field('urgentDeadline','Important deadline (if known)',{type:'date'})}
        </div>
        <label className="field"><span>Briefly tell us what you need help with *</span><textarea name="helpNeeded" value={form.helpNeeded||''} required rows={4} maxLength={6000} placeholder="A few sentences are enough. You can provide more detail later." onChange={event=>setField('helpNeeded',event.target.value)}/></label>
      </fieldset>
      <div className="intake-consent-grid">
        <label className="intake-checkbox"><input type="checkbox" required checked={Boolean(form.consentToContact)} onChange={event=>setField('consentToContact',event.target.checked)}/><span>I agree Turner Hopkins may contact me about this enquiry.</span></label>
        <label className="intake-checkbox"><input type="checkbox" required checked={Boolean(form.privacyAcknowledged)} onChange={event=>setField('privacyAcknowledged',event.target.checked)}/><span>I understand this is an initial enquiry and does not create an adviser-client relationship.</span></label>
      </div>
      <div className="intake-next-explainer"><strong>Next: help us understand your situation</strong><p>The assessment covers your visa position, work, qualifications and family. Answer what you can; you can save your progress and return later.</p></div>
      <p className="muted">We receive your initial enquiry when you select either option below, before you continue. The further assessment is optional, and its answers are saved to the same enquiry as you go.</p>
      <div className="intake-first-submit"><button className="btn dark" name="enquiryAction" value="continue" type="submit" disabled={submitting}>{submitting?'Sending enquiry…':'Send enquiry and continue'}</button><span>Continue to your assessment</span></div>
      <button className="intake-enquiry-only" name="enquiryAction" value="enquiry-only" type="submit" disabled={submitting}>Send enquiry only</button>
    </form>}
  </div>;
}

export function EnquiryChoice({onContinue,onSave,saving,error,status}) {
  return <div className="intake-enquiry-choice">
    <IntakeJourneyProgress stage="received"/>
    <p className="guided-kicker">Enquiry received</p>
    <h1>Your enquiry has been sent.</h1>
    <p>Our team has your contact details and initial enquiry. You can leave it with us for now, or continue with your assessment to help us understand your circumstances.</p>
    {error && <div className="error-box" role="alert">{error}</div>}
    {status && <p className="intake-submission-status saved" role="status">{status}</p>}
    <div className="intake-choice-finished"><h2>The next step is your assessment</h2><p>Your visa position, work and family details give our advisers a fuller picture and help them prepare a more relevant response. You can answer what you know and save the rest for later.</p><button type="button" className="btn dark" onClick={onContinue} disabled={saving}>{saving?'Opening…':'Continue to assessment'}</button><button type="button" className="btn ghost" onClick={onSave} disabled={saving}>{saving?'Sending…':'Email me a link for later'}</button><p className="muted">If you prefer to stop here, you can close this page. Your initial enquiry has already been received.</p></div>
    <p className="guided-urgent-note">For an urgent deadline or immediate visa issue, please contact <a href="mailto:immigration@turnerhopkins.co.nz">immigration@turnerhopkins.co.nz</a>.</p>
  </div>;
}
