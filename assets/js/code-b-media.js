(function(root) {
  'use strict';
  const own=(o,key)=>Object.prototype.hasOwnProperty.call(o,key);
  const isPreviewLocation=location=>(['localhost','127.0.0.1','[::1]'].includes(location.hostname) && new URLSearchParams(location.search).get('apercu')==='1') || new URLSearchParams(location.search).get('prevalidation')==='1';
  const localPath=/^assets\/images\/code-b\/generated\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:png|webp)$/;
  const originalSharedPaths=new WeakMap();
  const imagePath=(data,slug)=>data.images[slug] || `assets/images/code-b/${slug}.png`;
  function sharedPaths(data) {
    const owners=new Map();
    for(const q of data.questions)if(q.image) {
      const path=imagePath(data,q.image),ids=owners.get(path) || new Set();
      ids.add(q.id);owners.set(path,ids);
    }
    return new Set([...owners].filter(([,ids])=>ids.size>1).map(([path])=>path));
  }
  function requiresReview(data,slug) {
    return Boolean(slug && originalSharedPaths.get(data)?.has(imagePath(data,slug)));
  }
  function install(data,core,manifest) {
    if(manifest?.schemaVersion!==1 || !Array.isArray(manifest.entries))throw new Error('INVALID_MEDIA_MANIFEST');
    const questions=new Map(data.questions.map(q=>[q.id,q]));
    const ids=new Set(),paths=new Set(),digests=new Set(),updates=[];
    for(const entry of manifest.entries) {
      if(!entry || typeof entry.questionId!=='string' || !/^[a-z0-9-]+$/.test(entry.questionId) ||
        typeof entry.path!=='string' || !localPath.test(entry.path) || typeof entry.alt!=='string' || !entry.alt.trim() ||
        entry.status!=='visual_reviewed' || typeof entry.sha256!=='string' || !/^[a-fA-F0-9]{64}$/.test(entry.sha256))throw new Error('INVALID_MEDIA_ENTRY');
      const q=questions.get(entry.questionId),cq=own(core.questions,entry.questionId) && core.questions[entry.questionId];
      if(!q || !cq || cq.id!==q.id || q.archived || cq.archived)throw new Error('UNKNOWN_OR_STALE_MEDIA_QUESTION');
      const path=entry.path.toLowerCase(),digest=entry.sha256.toLowerCase();
      if(ids.has(q.id) || paths.has(path) || digests.has(digest))throw new Error('DUPLICATE_MEDIA_ENTRY');
      ids.add(q.id);paths.add(path);digests.add(digest);
      updates.push({q,cq,entry,slug:'original-'+q.id});
    }
    // Replacing other questions must not silently approve the last generic image.
    if(!originalSharedPaths.has(data))originalSharedPaths.set(data,sharedPaths(data));
    // Visual review covers the image only; editorial approval stays unchanged.
    for(const {q,cq,entry,slug} of updates) {
      data.images[slug]=entry.path;
      q.image=slug;q.alt=entry.alt;
      cq.image=slug;cq.alt=entry.alt;
      q.mediaSha256=entry.sha256;cq.mediaSha256=entry.sha256;
    }
  }
  async function load(data,core,location,fetcher) {
    if(!isPreviewLocation(location))return false;
    const response=await fetcher('assets/data/code-b-question-media.json',{cache:'no-store'});
    if(!response.ok)throw new Error('MEDIA_MANIFEST_UNAVAILABLE');
    install(data,core,await response.json());return true;
  }
  const api={install,load,requiresReview,sharedPaths};
  if(typeof module==='object' && module.exports)module.exports=api;
  root.BreteuilCodeMedia=api;
})(typeof globalThis!=='undefined' ? globalThis : this);
