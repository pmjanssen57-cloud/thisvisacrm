import React from 'react';
import './assessment-stages.css';

export function AssessmentStages({view,onChange,submitted=0,progress=0,initial=0,all=0}){
  const descriptions={submitted:'Questionnaires submitted by the applicant and ready for assessment review.',progress:'Saved questionnaires that have not been submitted. Follow up or view saved answers here.',initial:'An initial enquiry has been received, but the optional assessment has not been started. You can respond to the enquiry now.',all:'All retained intake records except archived records, including older and closed records. Check the submission label before reviewing. Standalone saved drafts remain in In progress.'};
  return <section className="assessment-stages" aria-label="Assessment submission stage"><div className="assessment-stage-tabs" role="group" aria-label="Assessment views">{[['submitted','Submitted',submitted],['progress','In progress',progress],['initial','Initial enquiry only',initial],['all','All intake records',all]].map(([key,label,count])=><button className={view===key?'active':''} type="button" key={key} aria-pressed={view===key} onClick={()=>onChange(key)}><span>{label}</span><strong>{count}</strong></button>)}</div><p>{descriptions[view]||descriptions.submitted}</p></section>;
}
export function RetainedAssessmentProgress({records=[],onOpen}){
  if(!records.length)return null;
  return <section className="assessment-retained" aria-label="Saved assessments without an active continuation link"><h3>Saved answers retained</h3><p>These assessments have saved answers but no active draft link in the current list. They have not been marked as submitted.</p>{records.map(r=><article key={r.id}><div><strong>{[r.firstName,r.lastName].filter(Boolean).join(' ')||'Unnamed applicant'}</strong><span>{r.email||'No email recorded'}</span><small>In progress · not submitted</small></div><button type="button" className="btn" onClick={()=>onOpen(r)}>View saved answers</button></article>)}</section>;
}
