const {test}=require('node:test');
const assert=require('node:assert/strict');

test('English answer keys ignore case and spaces while letter lengths count only letters',async()=>{
 const {MAX_ENGLISH_ANSWER_LENGTH,normalizeAnswer,isValidAnswer,answerLength}=await import('../src/answers.mjs');
 assert.equal(MAX_ENGLISH_ANSWER_LENGTH,20);
 assert.equal(normalizeAnswer(' WASHING   MACHINE ','en'),'washingmachine');
 assert.equal(normalizeAnswer(' Traffic\tLight ','en'),'trafficlight');
 assert.equal(answerLength('washing machine','en'),14);
 assert.equal(answerLength('cat','en'),3);
 assert.equal(answerLength('おちゃわん'),5);
 assert.equal(isValidAnswer('  TRAFFIC LIGHT ','en'),true);
 assert.equal(isValidAnswer('cafÉ','en'),false);
 assert.equal(isValidAnswer('ねこー'),true);
 assert.equal(isValidAnswer('猫'),false);
});
