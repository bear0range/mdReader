import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import react from '@vitejs/plugin-react';

const fixture =
  '# 标题\n\n同名与 **同名**\n\n- [ ] 校对\n\n公式 $E=mc^2$\n\n```mermaid\nflowchart LR\n A-->B\n```';
const fileCases = [
  '# 标题\r\n\r\n> # 引用标题\r\n\r\n需要改写的 **目标内容**\r\n\r\n## 后续标题\r\n',
  '# 标题\r\n\n> # 引用标题\r\n\n需要改写的 **目标内容**\r\n\n## 后续标题\r',
];
const entry = `
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import Editor from '/src/editor/Editor.tsx'
function Fixture() {
  const [text,setText] = useState(${JSON.stringify(fixture)}), [source,setSource] = useState(false)
  const editor = useRef(null), [formatState,setFormatState]=useState({bold:false,italic:false})
  return React.createElement(React.Fragment,null,
    React.createElement('button',{id:'mode',onClick:()=>setSource(v=>!v)},'切换'),
    ...${JSON.stringify(fileCases)}.map((value,index)=>React.createElement('button',{key:index,id:'case'+index,onClick:()=>{setSource(false);setText(value)}},'换行样例')),
    React.createElement('button',{id:'range',onMouseDown:e=>e.preventDefault(),onClick:e=>e.target.textContent=JSON.stringify(editor.current.getSelectionRange())},'范围'),
    React.createElement('button',{id:'replace',onMouseDown:e=>e.preventDefault(),onClick:()=>editor.current.replaceSelection('新文字')},'替换'),
    React.createElement('button',{id:'jump',onClick:()=>editor.current.scrollToHeading(1)},'跳转'),
    ...['bold','italic','code','strike','h2','bullet','ordered','quote'].map(action=>React.createElement('button',{key:action,id:action,onMouseDown:e=>e.preventDefault(),onClick:()=>editor.current.format(action),'aria-pressed':formatState[action]||false},action)),
    React.createElement(Editor,{ref:editor,onFormatState:setFormatState,docKey:'笔记/文档.md',value:text,onChange:setText,source,onSelection:()=>{},
      onImage:async file=>'图片/'+encodeURIComponent(file.name),onError:err=>{throw Error(err)}}),
    React.createElement('output',{id:'raw'},text),
    React.createElement('button',{id:'selected',onMouseDown:e=>e.preventDefault(),onClick:e=>e.target.textContent=editor.current.getSelection()},'选择'),
    React.createElement('button',{id:'html',onClick:async e=>{ const target=e.target; target.textContent=await editor.current.getHTML() }},'导出'))
}
createRoot(document.getElementById('root')).render(React.createElement(React.StrictMode,null,React.createElement(Fixture)))`;
const server = await createServer({
  configFile: false,
  logLevel: 'warn',
  optimizeDeps: { entries: ['src/editor/Editor.tsx'] },
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  plugins: [
    react(),
    {
      name: 'editor-test-page',
      resolveId(id) {
        if (id === '/editor-fixture.jsx') return '\0editor-fixture.jsx';
      },
      load(id) {
        if (id === '\0editor-fixture.jsx') return entry;
      },
      configureServer(s) {
        s.middlewares.use((req, res, next) => {
          if (req.url?.startsWith('/api/asset?')) {
            res.setHeader('Content-Type', 'image/png');
            res.end(
              Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/9gAAAABJRU5ErkJggg==',
                'base64',
              ),
            );
            return;
          }
          if (req.url !== '/editor-test') return next();
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          s.transformIndexHtml(
            '/editor-test',
            '<!doctype html><html><body><main id="root"></main><script type="module" src="/editor-fixture.jsx"></script></body></html>',
          ).then((html) => res.end(html), next);
        });
      },
    },
  ],
});
let browser;
try {
  await server.listen();
  const executablePath = [
    process.env.MOYE_CHROME,
    process.env.CHROME_PATH,
    join(process.env.PROGRAMFILES || '', 'Google/Chrome/Application/chrome.exe'),
    join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
    chromium.executablePath(),
  ].find((p) => p && existsSync(p));
  assert.ok(executablePath, 'Set MOYE_CHROME to a local Chromium/Chrome/Edge executable');
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  const address = server.httpServer.address();
  await page.goto('http://127.0.0.1:' + address.port + '/editor-test');
  const rich = page.locator('.ProseMirror');
  const raw = page.locator('#raw');
  await rich.getByRole('heading', { name: '标题' }).waitFor();
  await rich.locator('.katex').waitFor();
  await rich.locator('.md-block-preview svg').waitFor({ timeout: 60000 });
  await page.locator('#html').click();
  await page.waitForFunction(() =>
    document.querySelector('#html').textContent.includes('data:image/png;base64,'),
  );
  assert.match(await page.locator('#html').textContent(), /<math\b/);
  await rich.getByRole('checkbox').check();
  assert.match(await raw.textContent(), /\[x\] 校对/);
  await rich.locator('strong').evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    el.closest('[contenteditable]').focus();
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await page.locator('#selected').click();
  assert.equal(await page.locator('#selected').textContent(), '同名');
  await rich.getByRole('heading').click();
  await page.keyboard.press('End');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'shuru', selectionStart: 5, selectionEnd: 5 });
  await cdp.send('Input.imeSetComposition', { text: '输入', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.insertText', { text: '输入' });
  await page.waitForFunction(() =>
    document.querySelector('#raw').textContent.includes('# 标题输入'),
  );
  assert.equal((await raw.textContent()).split('输入').length, 2);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => !document.querySelector('#raw').textContent.includes('输入'));
  await page.keyboard.press('Control+Shift+z');
  await page.waitForFunction(() => document.querySelector('#raw').textContent.includes('输入'));
  await page.locator('#mode').click();
  const field = page.getByRole('textbox', { name: 'Markdown 源码' });
  assert.match(await field.inputValue(), /^# 标题输入/);
  await field.fill('# 源码模式导出\n\n```mermaid\nflowchart TD\n  X-->Y\n```');
  await page.locator('#html').click();
  await page.waitForFunction(
    () =>
      document.querySelector('#html').textContent.includes('源码模式导出') &&
      document.querySelector('#html').textContent.includes('data:image/png;base64,'),
  );
  await field.fill('## 改稿\n\n文本');
  await page.locator('#mode').click();
  await rich.getByRole('heading', { name: '改稿' }).waitFor();
  await rich.getByText('文本').click();
  await page.keyboard.press('End');
  await rich.evaluate((el) => {
    const data = new DataTransfer();
    data.items.add(new File(['png'], 'a.png', { type: 'image/png' }));
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await rich.getByRole('img', { name: 'a.png' }).waitFor({ state: 'attached' });
  assert.ok(
    (await rich.getByRole('img', { name: 'a.png' }).getAttribute('src')).startsWith(
      '/api/asset?path=',
    ),
  );
  await page.waitForFunction(() => document.querySelector('#raw').textContent.includes('a.png'));
  assert.match(await raw.textContent(), /!\[a.png\]\(/);
  await page.locator('#html').click();
  await page.waitForFunction(() =>
    document.querySelector('#html').textContent.includes('<h2>改稿</h2>'),
  );
  assert.match(await page.locator('#html').textContent(), /<h2>改稿<\/h2>/);
  for (const [index, original] of fileCases.entries()) {
    await page.locator('#case' + index).click();
    await rich.locator('strong').evaluate((el) => {
      el.closest('[contenteditable]').focus();
      const r = document.createRange();
      r.selectNodeContents(el);
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await page.locator('#mode').click();
    assert.equal(
      await field.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)),
      '目标内容',
    );
    await page.locator('#range').click();
    const offsets = JSON.parse(await page.locator('#range').textContent());
    assert.equal(original.slice(offsets.start, offsets.end), '目标内容');
    await page.locator('#replace').click();
    const expected = original.replace('目标内容', '新文字');
    await page.waitForFunction(
      (raw) => document.getElementById('raw').textContent === raw,
      expected,
    );
    await page.locator('#jump').click();
    assert.equal(
      await field.evaluate((el) => el.value.slice(el.selectionStart, el.selectionStart + 7)),
      '## 后续标题',
    );
    await page.keyboard.insertText('插入');
    await page.waitForFunction(
      (raw) => document.getElementById('raw').textContent === raw,
      expected.replace('## 后续标题', '插入## 后续标题'),
    );
    await page.locator('#case' + index).click();
    await rich.locator(':scope > h2').evaluate((el) => {
      const native = el.scrollIntoView.bind(el);
      window.jumpedHeading = null;
      el.scrollIntoView = (options) => {
        window.jumpedHeading = el.textContent;
        native(options);
      };
    });
    await page.locator('#jump').click();
    assert.equal(await page.evaluate(() => window.jumpedHeading), '后续标题');
  }
  await page.locator('#mode').click();
  await field.fill('第一行\n当前行\n最后行\n\n');
  const unformatted = await raw.textContent();
  await field.evaluate((el) => {
    el.focus();
    el.setSelectionRange(5, 5);
  });
  await page.locator('#bold').click();
  await page.waitForFunction(
    (expected) => document.getElementById('raw').textContent === expected,
    unformatted.replace('当前行', '**当前行**'),
  );
  await page.waitForFunction(
    () => document.getElementById('bold').getAttribute('aria-pressed') === 'true',
  );
  await page.locator('#italic').click();
  await page.waitForFunction(() =>
    document.querySelector('.md-source-active[data-bold=true][data-italic=true]'),
  );
  await page.locator('#bold').click();
  assert.equal(await field.inputValue(), '第一行\n*当前行*\n最后行\n\n');
  await page.locator('#italic').click();
  assert.equal(await field.inputValue(), '第一行\n当前行\n最后行\n\n');
  assert.equal(await page.locator('.md-source-line').count(), 5);
  await field.evaluate((el) => {
    el.focus();
    const i = el.value.indexOf('当前');
    el.setSelectionRange(i, i + 2);
  });
  await page.locator('#bold').click();
  assert.match(await field.inputValue(), /\*\*当前\*\*行/);
  await page.locator('#mode').click();
  await rich.locator('strong').click();
  await page.keyboard.press('End');
  await page.locator('#italic').click();
  assert.equal((await rich.locator('em').allTextContents()).join(''), '当前行');
  await rich.locator('p').last().click();
  await page.keyboard.press('Enter');
  assert.ok((await rich.locator('p').count()) >= 3);
  const afterEnter = await raw.textContent();
  await page.locator('#mode').click();
  assert.ok((await field.inputValue()).endsWith('\n\n'));
  await field.fill('代码\n\n```js\nconst a=1\n```');
  await field.evaluate((el) => {
    el.focus();
    const i = el.value.indexOf('const');
    el.setSelectionRange(i + 2, i + 2);
  });
  await page.locator('#bold').click();
  assert.equal(await field.inputValue(), '代码\n\n```js\nconst a=1\n```');
  await field.fill(afterEnter);
  // Source formatting uses complete selected/touched lines and exact original terminators.
  await page.locator('#case0').click();
  await page.locator('#mode').click();
  await field.evaluate((el) => {
    const p = el.value.indexOf('需要') + 1;
    el.focus();
    el.setSelectionRange(p, p);
  });
  await page.locator('#h2').click();
  const headed = fileCases[0].replace('需要改写', '## 需要改写');
  assert.equal(await raw.textContent(), headed);
  await page.locator('#bullet').click();
  assert.equal(await raw.textContent(), headed.replace('## 需要改写', '- ## 需要改写'));
  await page.locator('#ordered').click();
  await page.locator('#quote').click();
  assert.equal(await raw.textContent(), headed.replace('## 需要改写', '> 1. ## 需要改写'));
  await field.fill('AAAA\nBBBB\nCCCC');
  await field.evaluate((el) => {
    el.focus();
    el.setSelectionRange(2, 7);
  });
  await page.locator('#ordered').click();
  assert.equal(await field.inputValue(), '1. AAAA\n2. BBBB\nCCCC');
  await field.fill('**abcdef**');
  await field.evaluate((el) => {
    el.focus();
    el.setSelectionRange(4, 6);
  });
  await page.locator('#bold').click();
  assert.equal(await field.inputValue(), '**ab**cd**ef**');
  assert.equal(
    await field.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)),
    'cd',
  );
  // Both logical line edges stay inside newly applied source markers.
  for (const pos of [0, 3]) {
    await field.fill('甲乙丙');
    await field.evaluate((el, p) => {
      el.focus();
      el.setSelectionRange(p, p);
    }, pos);
    await page.locator('#bold').click();
    await page.keyboard.insertText('新');
    assert.equal(await field.inputValue(), pos === 0 ? '**新甲乙丙**' : '**甲乙丙新**');
  }
  await field.fill('');
  await field.focus();
  await page.keyboard.press('Enter');
  await page.locator('#italic').click();
  assert.equal((await field.inputValue()).trim(), '');
  await cdp.send('Input.imeSetComposition', { text: 'ceshi', selectionStart: 5, selectionEnd: 5 });
  await cdp.send('Input.imeSetComposition', { text: '测试', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.insertText', { text: '测试' });
  await page.waitForFunction(() => document.querySelector('.moye-source').value.endsWith('*测试*'));
  await page.keyboard.press('Control+z');
  assert.ok(!(await field.inputValue()).includes('ceshi'));
  const syntaxCases = [
    { text: '**abcd** xyz', selection: 'cd** xy', expected: '**abcd xy**z', visual: 'abcd xyz' },
    {
      text: '[guide](https://example.org) next',
      selection: 'ide](https://example.org) ne',
      expected: '[gu**ide**](https://example.org) **ne**xt',
      visual: 'guide next',
      href: 'https://example.org',
    },
    {
      text: 'a bold text',
      selection: ' bold ',
      expected: 'a **bold** text',
      visual: 'a bold text',
    },
  ];
  for (const sample of syntaxCases) {
    await field.fill(sample.text);
    await field.evaluate((el, selected) => {
      el.focus();
      const a = el.value.indexOf(selected);
      el.setSelectionRange(a, a + selected.length);
    }, sample.selection);
    await page.locator('#bold').click();
    assert.equal(await field.inputValue(), sample.expected);
    await page.locator('#mode').click();
    assert.equal(await rich.textContent(), sample.visual);
    if (sample.href) {
      const anchors = await rich
        .locator('a')
        .evaluateAll((elements) =>
          elements.map((el) => ({ text: el.textContent, href: el.getAttribute('href') })),
        );
      assert.equal(anchors.map((a) => a.text).join(''), 'guide');
      assert.ok(anchors.every((a) => a.href === sample.href));
    }
    await page.locator('#mode').click();
  }
  const measurements = await page.evaluate(async () => {
    const { sourceLines, sourceFormatState, sourceMarkPlan } = await import(
      '/src/editor/source-format.ts'
    );
    const samples = [];
    for (const prefix of ['', '- ']) {
      const doc = Array.from(
        { length: 1000 },
        (_, i) => prefix + '段落' + i + ' 包含 **文字**。',
      ).join('\n');
      const rows = sourceLines(doc),
        pos = doc.indexOf('段落990');
      const stamp = performance.now();
      const state = sourceFormatState(rows, pos, pos);
      const elapsed = performance.now() - stamp;
      const again = performance.now();
      sourceFormatState(rows, pos + 1, pos + 1);
      const cachedMs = performance.now() - again;
      const plan = sourceMarkPlan(rows, pos, pos + 5, 'italic');
      if (!plan?.raw.includes('*段落990*'))
        throw Error('Large block mark did not target its selected logical line');
      samples.push({
        kind: prefix ? 'list' : 'softbreak',
        lines: 1000,
        ms: Math.round(elapsed),
        cachedMs: Math.round(cachedMs),
        state,
      });
    }
    return samples;
  });
  console.log('Source caret benchmark', JSON.stringify(measurements));
  assert.deepEqual(errors, []);
  console.log(
    'Editor browser checks passed: rich rendering, task toggle, KaTeX, Mermaid, repeated selection, Chinese IME composition, undo/redo, source sync, image paste, export HTML.',
  );
} finally {
  await server.waitForRequestsIdle();
  await browser?.close();
  await server.close();
}
