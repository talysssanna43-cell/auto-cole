(function (root) {
  'use strict';
  const VERSION = 2;
  function shuffle(items, random = Math.random) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }
  function create(session, mode = 'practice', ids = null, now = Date.now()) {
    const questionIds = ids ? session.questions.filter(q => ids.includes(q.id)).map(q => q.id) : session.questions.map(q => q.id);
    if (!questionIds.length) throw new Error('EMPTY_ATTEMPT');
    return { version: VERSION, sessionId: session.id, mode: ids ? 'review' : mode, questionIds,
      order: Object.fromEntries(questionIds.map(id => [id, shuffle([0, 1, 2, 3])])),
      answers: {}, selected: {}, index: 0, startedAt: now,
      deadline: mode === 'timed' && !ids ? now + 900000 : null, finishedAt: null, expired: false };
  }
  function valid(a, session) {
    if (!a || a.version !== VERSION || a.sessionId !== session.id || !['practice', 'timed', 'review'].includes(a.mode)) return false;
    if (!Array.isArray(a.questionIds) || !a.questionIds.length || new Set(a.questionIds).size !== a.questionIds.length) return false;
    if (!a.questionIds.every(id => session.questions.some(q => q.id === id))) return false;
    if (a.mode !== 'review' && a.questionIds.length !== session.questions.length) return false;
    if (!Number.isInteger(a.index) || a.index < 0 || a.index >= a.questionIds.length || !Number.isFinite(a.startedAt)) return false;
    if (a.mode === 'timed' && (!Number.isFinite(a.deadline) || a.deadline < a.startedAt)) return false;
    if (a.finishedAt !== null && !Number.isFinite(a.finishedAt)) return false;
    if (!a.order || !a.answers || !a.selected) return false;
    for (const id of a.questionIds) {
      if (!Array.isArray(a.order[id]) || a.order[id].length !== 4 || [...a.order[id]].sort().join() !== '0,1,2,3') return false;
    }
    return [a.answers, a.selected].every(map => Object.entries(map).every(([id, value]) =>
      a.questionIds.includes(id) && Number.isInteger(value) && value >= 0 && value < 4));
  }
  function expired(a, now = Date.now()) { return a.mode === 'timed' && now >= a.deadline; }
  function select(a, id, answer, now = Date.now()) {
    if (a.finishedAt !== null || expired(a, now) || Object.hasOwn(a.answers, id) || !a.questionIds.includes(id) || ![0, 1, 2, 3].includes(answer)) return false;
    a.selected[id] = answer;
    return true;
  }
  function confirm(a, id, now = Date.now()) {
    if (a.finishedAt !== null || expired(a, now) || Object.hasOwn(a.answers, id) || !Object.hasOwn(a.selected, id)) return false;
    a.answers[id] = a.selected[id];
    return true;
  }
  function summary(a, session) {
    const wrong = a.questionIds.filter(id => a.answers[id] !== session.questions.find(q => q.id === id).correct);
    return { total: a.questionIds.length, answered: Object.keys(a.answers).length,
      score: a.questionIds.length - wrong.length, wrong };
  }
  function finish(a, session, now = Date.now()) {
    if (a.finishedAt !== null) return false;
    if (Object.keys(a.answers).length < a.questionIds.length && !expired(a, now)) return false;
    a.expired = expired(a, now);
    a.finishedAt = now;
    return true;
  }
  const api = { VERSION, shuffle, create, valid, select, confirm, summary, finish, expired };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PermitQuiz = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
