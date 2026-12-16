const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');

test('interface text, dynamic messages, and accessibility labels switch both ways',async()=>{
 const dom=new JSDOM('<!doctype html><html lang="ja"><body><h1>描いて、当てて、</h1><button aria-label="消しゴム">消</button><p id="dynamic">開始できませんでした。</p></body></html>');
 global.document=dom.window.document;global.MutationObserver=dom.window.MutationObserver;
 const {applyLocale}=await import('../src/i18n.mjs?test=locale');
 applyLocale('en');
 assert.equal(document.querySelector('h1').textContent,'Draw, guess, and');
 assert.equal(document.querySelector('button').getAttribute('aria-label'),'Eraser');
 assert.equal(document.querySelector('p').textContent,'Could not start the game.');
 document.querySelector('p').textContent='時間切れ！';await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(document.querySelector('p').textContent,'Time is up!');
 applyLocale('ja');
 assert.equal(document.querySelector('h1').textContent,'描いて、当てて、');
 assert.equal(document.querySelector('p').textContent,'時間切れ！');
 delete global.document;delete global.MutationObserver;dom.window.close();
 const page=new JSDOM(fs.readFileSync('public/index.html','utf8'));
 global.document=page.window.document;global.MutationObserver=page.window.MutationObserver;
 applyLocale('en');await new Promise(resolve=>setTimeout(resolve,0));
 const japaneseText=[...document.querySelectorAll('body *')].flatMap(element=>[...element.childNodes].filter(node=>node.nodeType===3&&/[ぁ-んァ-ヶ一-龠]/.test(node.nodeValue)).map(node=>node.nodeValue.trim()).filter(Boolean));
 assert.deepEqual(japaneseText,[],'English locale must translate every static screen label');
 delete global.document;delete global.MutationObserver;page.window.close();
});
