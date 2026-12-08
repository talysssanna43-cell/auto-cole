(function(root) {
  'use strict';
  const own=(o,key)=>Object.prototype.hasOwnProperty.call(o,key);
  const isLocalPreview=location=>['localhost','127.0.0.1','[::1]'].includes(location.hostname) && new URLSearchParams(location.search).get('apercu')==='1';
  const isEditorialReview=location=>new URLSearchParams(location.search).get('prevalidation')==='1';
  const isPreviewLocation=location=>isLocalPreview(location) || isEditorialReview(location);
  function reviseBase(base,revisions=[]) {
    const data=structuredClone(base),retired=[],replacements=new Map(),known=new Set(data.questions.map(q=>q.id));
    for(const revision of revisions) {
      const previous=data.questions.find(q=>q.id===revision.replaces);
      if(!previous || replacements.has(previous.id) || !/^[a-z0-9-]+$/.test(revision.id) || known.has(revision.id) || revision.topic!==previous.topic ||
        !revision.prompt?.trim() || !revision.explanation?.trim() || !revision.sourceTitle?.trim() ||
        !Array.isArray(revision.choices) || revision.choices.length<2 || revision.choices.length>4 || revision.choices.some(c=>typeof c!=='string' || !c.trim()) || new Set(revision.choices).size!==revision.choices.length ||
        !Array.isArray(revision.correct) || !revision.correct.length || revision.correct.length>3 || new Set(revision.correct).size!==revision.correct.length || revision.correct.some(i=>!Number.isInteger(i) || i<0 || i>=revision.choices.length) ||
        !['retain','withdraw'].includes(revision.mediaDisposition) || !revision.mediaReason?.trim())throw new Error('INVALID_BASE_REVISION');
      let url;try{url=new URL(revision.sourceUrl);}catch{throw new Error('INVALID_BASE_REVISION_SOURCE');}
      if(url.protocol!=='https:' || url.username || url.password)throw new Error('INVALID_BASE_REVISION_SOURCE');
      const source='base-revision-'+revision.id;
      if(own(data.sources,source))throw new Error('INVALID_BASE_REVISION_SOURCE');
      const question={...previous,id:revision.id,prompt:revision.prompt,choices:[...revision.choices],correct:[...revision.correct],explanation:revision.explanation,source,editorialStatus:'review_required',editorialPreview:true};
      if(revision.mediaDisposition==='withdraw'){question.image=null;question.alt='';delete question.highlights;}
      retired.push({...previous,archived:true});known.add(question.id);replacements.set(previous.id,question.id);
      data.questions[data.questions.indexOf(previous)]=question;
      data.sources[source]=[revision.sourceTitle,revision.sourceUrl];
    }
    const history=[];
    data.sessions=data.sessions.map(session=>{
      if(!session.questionIds.some(id=>replacements.has(id)))return session;
      const questionIds=session.questionIds.map(id=>replacements.get(id) || id);
      let hash=2166136261;for(const c of JSON.stringify(questionIds))hash=Math.imul(hash^c.charCodeAt(0),16777619)>>>0;
      history.push({...session,catalogs:[],archived:true});
      return {...session,id:session.id+'-v'+hash.toString(16).padStart(8,'0'),questionIds,editorialPreview:true};
    });
    if(new Set([...data.sessions,...history].map(s=>s.id)).size!==data.sessions.length+history.length)throw new Error('INVALID_BASE_REVISION_SESSION');
    data.sessions.push(...history);data.archivedQuestions=[...(data.archivedQuestions || []),...retired];
    return data;
  }
  function install(data,core,payload) {
    if(data.previewCatalog)return;
    if(payload?.baseRevisions!==undefined) {
      if(!Array.isArray(payload.baseRevisions))throw new Error('INVALID_BASE_REVISION');
      if(payload.baseRevisions.length) {
        // Stage the entire catalog so a later invalid draft cannot partially replace history.
        const next=reviseBase(data,payload.baseRevisions);
        const staged={questions:{...core.questions},sessions:{...core.sessions}};
        for(const q of [...next.questions,...next.archivedQuestions])staged.questions[q.id]=q;
        for(const s of next.sessions)staged.sessions[s.id]=s;
        install(next,staged,{...payload,baseRevisions:[]});
        Object.assign(data,next);Object.assign(core.questions,staged.questions);Object.assign(core.sessions,staged.sessions);
        return;
      }
    }
    if(payload?.schemaVersion!==1 || payload.baseVersion!==data.version || payload.editorialPreview!==true || !Array.isArray(payload.questions) || !Array.isArray(payload.sessions) || !payload.sources || !payload.catalog)throw new Error('INVALID_PREVIEW_CATALOG');
    const topics=new Set(data.topics.map(t=>t.id)),ids=new Set([...data.questions,...(data.archivedQuestions || [])].map(q=>q.id)),sessionIds=new Set(data.sessions.map(s=>s.id));
    const archived=payload.archivedQuestions || [];
    if(!Array.isArray(archived) || archived.some(q=>!q.archived))throw new Error('INVALID_PREVIEW_ARCHIVE');
    for(const q of [...payload.questions,...archived]) {
      if(!/^[a-z0-9-]+$/.test(q.id) || ids.has(q.id) || !topics.has(q.topic) || !q.editorialPreview || q.image!==null || !q.prompt || !q.explanation || !Array.isArray(q.choices) || q.choices.length<2 || q.choices.length>4 || !Array.isArray(q.correct) || !q.correct.length || new Set(q.correct).size!==q.correct.length || q.correct.some(i=>!Number.isInteger(i) || i<0 || i>=q.choices.length))throw new Error('INVALID_PREVIEW_QUESTION');
      const source=payload.sources[q.source];
      if(own(data.sources,q.source) || !Array.isArray(source) || !source[0] || new URL(source[1]).protocol!=='https:')throw new Error('INVALID_PREVIEW_SOURCE');
      ids.add(q.id);
    }
    const testIds=new Set(data.sessions.filter(s=>s.catalogs?.includes('tests')).flatMap(s=>s.questionIds));
    for(const s of payload.sessions) {
      if(!/^[a-z0-9-]+$/.test(s.id) || sessionIds.has(s.id) || !s.editorialPreview || !['full','theme'].includes(s.scope) || !Array.isArray(s.questionIds) || !s.questionIds.length || new Set(s.questionIds).size!==s.questionIds.length || !s.questionIds.every(id=>ids.has(id)) || (s.scope==='full' && s.questionIds.length!==40))throw new Error('INVALID_PREVIEW_SESSION');
      sessionIds.add(s.id);
      if(s.catalogs?.includes('tests'))for(const id of s.questionIds) {
        if(testIds.has(id))throw new Error('REUSED_PREVIEW_TEST_QUESTION');
        testIds.add(id);
      }
    }
    const catalog=payload.catalog;
    if(catalog.newQuestions!==payload.questions.length || catalog.draftTests!==payload.sessions.filter(s=>s.catalogs?.includes('tests')).length || catalog.draftExams!==payload.sessions.filter(s=>s.catalogs?.includes('exams')).length || !Array.isArray(catalog.extraThemeSessionIds) || !catalog.extraThemeSessionIds.every(id=>payload.sessions.some(s=>s.id===id && s.scope==='theme')))throw new Error('INVALID_PREVIEW_COUNTS');
    data.questions.push(...payload.questions);data.sessions.push(...payload.sessions);
    Object.assign(data.sources,payload.sources);
    for(const q of payload.questions)core.questions[q.id]=q;
    for(const q of archived)core.questions[q.id]=q;
    for(const s of payload.sessions)core.sessions[s.id]=s;
    data.previewCatalog=payload.catalog;
  }
  async function load(data,core,location,fetcher) {
    if(!isPreviewLocation(location))return false;
    const response=await fetcher('assets/data/code-b-editorial-preview.json',{cache:'no-store'});
    if(!response.ok)throw new Error('PREVIEW_CATALOG_UNAVAILABLE');
    install(data,core,await response.json());return true;
  }
  const api={isLocalPreview,isEditorialReview,isPreviewLocation,reviseBase,install,load};
  if(typeof module==='object' && module.exports)module.exports=api;
  root.BreteuilCodePreview=api;
})(typeof globalThis!=='undefined' ? globalThis : this);
