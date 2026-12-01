import React from 'react';

export default function InitialEnquiry({form,setField,goals,countries,submitting,error,onSubmit,onRestore,onDiscard,hasRecovery,resumeLoading}) {
  const field=(name,label,options={}) => <label className="field"><span>{label}{options.required?' *':''}</span><input {...options} name={name} value={form[name]||''} onChange={event=>setField(name,event.target.value)}/></label>;
  const select=(name,label,options,required=false) => <label className="field"><span>{label}{required?' *':''}</span><select name={name} value={form[name]||''} required={required} onChange={event=>setField(name,event.target.value)}><option value="">Please select</option>{options.map(option=><option key={option} value={option}>{option}</option>)}</select></label>;
  return <div className="intake-first-contact">
    <p className="guided-kicker">Start with a short enquiry</p>
    <h1>How can we help?</h1>
    <p className="intake-first-intro">Tell us the basics and send your enquiry to our team. You can choose to add more detail afterwards.</p>
    <div className="intake-first-reassurance"><span>No documents needed</span><span>Further questions are optional</span></div>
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
      <p className="muted">Your enquiry is sent when you press the button below. If you choose to continue afterwards, we save your additional answers as you go and keep your continuation link available for 30 days.</p>
      <div className="intake-first-submit"><button className="btn dark" type="submit" disabled={submitting}>{submitting?'Sending enquiry…':'Send enquiry'}</button><span>You can stop after sending.</span></div>
    </form>}
  </div>;
}

export function EnquiryChoice({onContinue,onFinish,onSave,finished,saving,error,status}) {
  return <div className="intake-enquiry-choice">
    <div className="intake-choice-check" aria-hidden="true">✓</div>
    <p className="guided-kicker">Enquiry received</p>
    <h1>Your enquiry has been sent.</h1>
    <p>Our team will review your enquiry and contact you about the next step. You do not need to answer any more questions to send it.</p>
    {error && <div className="error-box" role="alert">{error}</div>}
    {status && <p className="intake-submission-status saved" role="status">{status}</p>}
    {!finished ? <div className="intake-choice-options">
      <section><h2>Leave it with us</h2><p>You have done enough for now. Our team has your initial enquiry.</p><button type="button" className="btn" onClick={onFinish} disabled={saving}>Finish here</button></section>
      <section><h2>Add more detail</h2><p>Help us prepare by providing more information about your circumstances. This is optional, and your answers will be saved as you go.</p><button type="button" className="btn dark" onClick={onContinue} disabled={saving}>{saving?'Opening…':'Add more detail'}</button></section>
    </div> : <div className="intake-choice-finished"><h2>Thank you. We’ll take it from here.</h2><p>You can close this page. If you would like to add information later, you can email yourself a secure continuation link.</p><button type="button" className="btn" onClick={onSave} disabled={saving}>{saving?'Sending…':'Email me a continuation link'}</button><button type="button" className="btn ghost" onClick={onContinue} disabled={saving}>Add more detail now</button></div>}
    <p className="guided-urgent-note">For an urgent deadline or immediate visa issue, please contact <a href="mailto:immigration@turnerhopkins.co.nz">immigration@turnerhopkins.co.nz</a>.</p>
  </div>;
}
