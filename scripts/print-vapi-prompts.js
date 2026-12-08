const { buildFirstMessage, buildSystemPrompt } = require('./vapi-assistant-config');

console.log('=== PREMIER MESSAGE ===\n');
console.log(buildFirstMessage());
console.log('\n=== PROMPT SYSTEME ===\n');
console.log(buildSystemPrompt());
