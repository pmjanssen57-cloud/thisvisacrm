// A saved review is complete independently of whether a commercial client is linked.
import {assessmentInbox} from './assessment-inbox.mjs';
export const employerNeedsReview = (q = {}) => !q.commercialClientId && !['Processed','Linked'].includes(q.status) && q.review?.status !== 'Reviewed';
export function enquiryAttentionCounts({ contacts = [], intakes = [], drafts = [], employers = [], seminars = [], feedback = [] } = {}) {
 const assessments=assessmentInbox(intakes,drafts);
 const counts = { contacts:contacts.filter(q=>q.status==='New').length, intakes:assessments.submitted.filter(q=>q.status==='New'&&!q.convertedClientId).length, initials:assessments.initial.filter(q=>q.status==='New'&&!q.convertedClientId).length, employers:employers.filter(employerNeedsReview).length, seminars:seminars.filter(q=>q.status==='New').length, feedback:feedback.filter(q=>q.status==='New').length };
 return {...counts,total:Object.values(counts).reduce((sum,n)=>sum+n,0)};
}
