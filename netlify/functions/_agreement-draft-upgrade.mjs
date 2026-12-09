import {randomUUID} from 'node:crypto';
import content from '../../public/agreement-adviser-content.js';

export function upgradeAgreementLibrary(value={},advisers=[]){
  const next=structuredClone(value);
  if(next.adviserPresentationVersion===content.VERSION)return next;
  if(next.masterState?.sections){
    const original=next.masterState;
    const upgraded=content.upgradeDraft({...original,status:'Draft',sentAt:'',issuedAt:'',acceptedAt:'',acceptedBy:'',signatories:[]},advisers);
    next.masterState={...original,sections:upgraded.sections,adviserPresentationVersion:content.VERSION,adviserTeam:upgraded.adviserTeam};
  }
  for(const entry of Object.values(next.masters||{})){
    if(entry.draft)entry.draft=content.upgradeMaster(entry.draft,advisers);
    if(entry.published){
      const old=JSON.stringify(entry.published),published=content.upgradeMaster(entry.published,advisers);
      if(JSON.stringify(published)!==old){
        entry.published=published;entry.publishedAt=new Date().toISOString();
        entry.sequence=(Number(entry.sequence)||entry.versions?.length||0)+1;
        const versions=[...(entry.versions||[]),{id:randomUUID(),label:'v'+entry.sequence,at:entry.publishedAt,note:'Add named adviser team and consistent adviser sign-off (v0.18.26).',snapshot:structuredClone(published)}];
        if(versions.length>20)entry.adviserPresentationPriorVersions=[...(entry.adviserPresentationPriorVersions||[]),...versions.slice(0,-20)];
        entry.versions=versions.slice(-20);
      }
    }
  }
  next.adviserPresentationVersion=content.VERSION;
  // A new revision makes an already-open editor fail safely rather than overwrite
  // the template update with a stale library copy.
  next.revision=randomUUID();next.updatedAt=new Date().toISOString();return next;
}

export async function upgradeAgreementDrafts(database){
  const advisers=await database.sql`SELECT id, name, licence, active FROM advisers ORDER BY name ASC`;
  const rows=await database.sql`
    SELECT a.id, a.status, a.studio_state FROM agreement_sets a
     WHERE a.status IN ('Draft','Ready') AND a.issued_at IS NULL AND a.accepted_at IS NULL
       AND COALESCE(a.manual_status::text,'{}') IN ('{}','null')
       AND a.studio_state->>'adviserPresentationVersion' IS DISTINCT FROM ${content.VERSION}
       AND NOT EXISTS (SELECT 1 FROM agreement_signatories s WHERE s.agreement_id=a.id)`;
  let drafts=0,libraries=0;
  for(const row of rows){
    const old=row.studio_state||{};
    if(!content.eligible({...old,status:row.status}))continue;
    const next=content.upgradeDraft({...old,status:row.status},advisers);
    if(next.adviserPresentationVersion!==content.VERSION)continue;
    const changed=await database.sql`
      UPDATE agreement_sets a SET studio_state=${JSON.stringify(next)}::jsonb,
        updated_by='Agreement adviser update v0.18.26', updated_at=NOW()
       WHERE a.id=${row.id} AND a.studio_state=${JSON.stringify(old)}::jsonb
         AND a.status IN ('Draft','Ready') AND a.issued_at IS NULL AND a.accepted_at IS NULL
         AND COALESCE(a.manual_status::text,'{}') IN ('{}','null')
         AND NOT EXISTS (SELECT 1 FROM agreement_signatories s WHERE s.agreement_id=a.id)
       RETURNING a.id`;
    drafts+=changed.length;
  }
  const libraryRows=await database.sql`SELECT id, library_json FROM agreement_template_library WHERE id IN ('master','blocks83-team')`;
  for(const row of libraryRows){
    const old=row.library_json||{};if(old.adviserPresentationVersion===content.VERSION)continue;
    const next=upgradeAgreementLibrary(old,advisers);
    const changed=await database.sql`UPDATE agreement_template_library SET library_json=${JSON.stringify(next)}::jsonb,
      updated_by='Agreement adviser update v0.18.26',updated_at=NOW()
      WHERE id=${row.id} AND library_json=${JSON.stringify(old)}::jsonb RETURNING id`;
    libraries+=changed.length;
  }
  return {drafts,libraries};
}
