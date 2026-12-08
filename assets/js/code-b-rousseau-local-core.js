(function(root){
  'use strict';
  function groups(q){
    if(q.subQuestions)return q.subQuestions.map((s,n)=>({id:'g'+n,label:s.prompt,sourceChoiceConnector:s.sourceChoiceConnector,indexes:[...s.choiceIndexes],type:'radio'}));
    if(q.subquestions){let offset=0;return q.subquestions.map((s,n)=>{const start=offset;offset+=s.choices.length;return{id:'g'+n,label:s.text,sourceChoiceConnector:s.sourceChoiceConnector,indexes:s.choices.map((_,i)=>start+i),type:s.correct.length===1?'radio':'checkbox'};});}
    const recordedGroups=q.sourceChoiceGroups||q.choiceGroups;
    if(recordedGroups){
      const result=recordedGroups.map((s,n)=>{
        const indexes=[...(s.choices||s.choiceIndices||[])];
        return{id:'g'+n,label:s.text??s.prompt??'',sourceChoiceConnector:s.sourceChoiceConnector,indexes,type:q.correct.filter(i=>indexes.includes(i)).length===1?'radio':'checkbox'};
      });
      const indexes=result.flatMap(g=>g.indexes);
      if(indexes.length!==q.choices.length||indexes.some((index,i)=>index!==i))throw Error('SOURCE_GROUP_ORDER');
      return result;
    }
    if(!q.content || !q.choices.some(c=>typeof c==='object'&&c.group))return[{id:'g0',label:'',indexes:q.choices.map((_,i)=>i),type:q.correct.length===1?'radio':'checkbox'}];
    const result=[];let cursor=0;
    for(let i=0;i<q.choices.length;){const group=q.choices[i].group;let end=i+1;while(end<q.choices.length&&q.choices[end].group===group)end++;
      const first=q.content.indexOf(q.choices[i].text,cursor);if(first<0)throw Error('SOURCE_CHOICE_ABSENT');
      const label=q.content.slice(cursor,first);for(let n=i;n<end;n++){const at=q.content.indexOf(q.choices[n].text,cursor);if(at<0)throw Error('SOURCE_CHOICE_ORDER');cursor=at+q.choices[n].text.length;}
      result.push({id:'g'+result.length,label,indexes:Array.from({length:end-i},(_,n)=>i+n),type:q.choices[i].type||'checkbox'});i=end;
    }return result;
  }
  function same(a,b){return Array.isArray(a)&&new Set(a).size===a.length&&a.length===b.length&&a.every(i=>b.includes(i));}
  function select(q,values,index){if(!Number.isInteger(index)||index<0||index>=q.choices.length)throw Error('INVALID_CHOICE');const group=groups(q).find(g=>g.indexes.includes(index));const next=group.type==='radio'?values.filter(i=>!group.indexes.includes(i)):values.filter(i=>i!==index);if(group.type==='radio'||!values.includes(index))next.push(index);return next.sort((a,b)=>a-b);}
  function score(session,answers){const correct=session.questions.filter(q=>same(answers[q.id]||[],q.sourceQuestion.correct)).length;return{correct,total:session.questions.length};}
  function heading(q){return typeof q.sourceHeading==='string'?q.sourceHeading:q.text||'';}
  function connector(q){return q.sourceChoiceConnector||q.sourceChoiceSeparator||q.questionConnector||'';}
  function sourceNarrationUrl(q,phase){
    if(!['Q','R'].includes(phase))return '';
    const fields=phase==='Q'?['questionAudioUrl','sourceQuestionAudioUrl','sourceQuestionAudioUrlObserved','sourceAudioUrlObserved']:['correctionAudioUrl','sourceCorrectionAudioUrl','sourceCorrectionAudioUrlObserved'];
    const urls=fields.map(field=>String(q[field]||'').trim()).filter(Boolean);
    if(!urls.length)return '';
    const matches=urls.map(url=>url.match(/^https:\/\/medias\.easysysteme\.fr\/easyweb\/voiture\/(\d{2})\/(\d{2})\/(\d{2})\/(\d{6})_BT_([QR])\.mp3(?:\?[^#\s]*)?$/));
    if(matches.some(m=>!m||m[1]+m[2]+m[3]!==m[4]||m[5]!==phase||(q.sourceMediaId&&String(q.sourceMediaId)!==m[4])))return '';
    if(new Set(matches.map(m=>m[4])).size!==1)return '';
    // Return only a literal recorded URL; never infer the other audio phase.
    return urls[0];
  }
  const api={groups,same,select,score,heading,connector,sourceNarrationUrl};if(typeof module==='object'&&module.exports)module.exports=api;else root.RousseauLocalCore=api;
})(typeof globalThis==='object'?globalThis:this);
