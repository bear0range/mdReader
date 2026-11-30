import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import react from '@vitejs/plugin-react'

const fixture = '# 标题\n\n同名与 **同名**\n\n- [ ] 校对\n\n公式 $E=mc^2$\n\n```mermaid\nflowchart LR\n A-->B\n```'
const entry = `
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import Editor from '/src/editor/Editor.tsx'
function Fixture() {
  const [text,setText] = useState(${JSON.stringify(fixture)}), [source,setSource] = useState(false)
  const editor = useRef(null)
  return React.createElement(React.Fragment,null,
    React.createElement('button',{id:'mode',onClick:()=>setSource(v=>!v)},'切换'),
    React.createElement(Editor,{ref:editor,docKey:'笔记/文档.md',value:text,onChange:setText,source,onSelection:()=>{},
      onImage:async file=>'图片/'+encodeURIComponent(file.name),onError:err=>{throw Error(err)}}),
    React.createElement('output',{id:'raw'},text),
    React.createElement('button',{id:'selected',onMouseDown:e=>e.preventDefault(),onClick:e=>e.target.textContent=editor.current.getSelection()},'选择'),
    React.createElement('button',{id:'html',onClick:async e=>{ const target=e.target; target.textContent=await editor.current.getHTML() }},'导出'))
}
createRoot(document.getElementById('root')).render(React.createElement(React.StrictMode,null,React.createElement(Fixture)))`
const server = await createServer({
  configFile: false, logLevel: 'warn', optimizeDeps: { entries: ['src/editor/Editor.tsx'] }, server: { host: '127.0.0.1', port: 0, hmr:false, watch:null },
  plugins: [react(), {
    name:'editor-test-page',
    resolveId(id) { if (id === '/editor-fixture.jsx') return '\0editor-fixture.jsx' },
    load(id) { if (id === '\0editor-fixture.jsx') return entry },
    configureServer(s) {
      s.middlewares.use((req,res,next) => {
        if (req.url?.startsWith('/api/asset?')) {
          res.setHeader('Content-Type','image/png')
          res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/9gAAAABJRU5ErkJggg==','base64'))
          return
        }
        if (req.url !== '/editor-test') return next()
        res.setHeader('Content-Type','text/html; charset=utf-8')
        s.transformIndexHtml('/editor-test','<!doctype html><html><body><main id="root"></main><script type="module" src="/editor-fixture.jsx"></script></body></html>')
          .then(html=>res.end(html),next)
      })
    },
  }],
})
let browser
try {
  await server.listen()
  const executablePath = [
    process.env.MOYE_CHROME, process.env.CHROME_PATH,
    join(process.env.PROGRAMFILES || '', 'Google/Chrome/Application/chrome.exe'),
    join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/chromium', '/usr/bin/google-chrome', chromium.executablePath(),
  ].find(p=>p && existsSync(p))
  assert.ok(executablePath,'Set MOYE_CHROME to a local Chromium/Chrome/Edge executable')
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e=>{ errors.push(e.message); console.error(e.message) })
  const address = server.httpServer.address()
  await page.goto('http://127.0.0.1:' + address.port + '/editor-test')
  const rich = page.locator('.ProseMirror')
  const raw = page.locator('#raw')
  await rich.getByRole('heading',{name:'标题'}).waitFor()
  await rich.locator('.katex').waitFor()
  await rich.locator('.md-block-preview svg').waitFor({ timeout:60000 })
  await page.locator('#html').click()
  await page.waitForFunction(()=>document.querySelector('#html').textContent.includes('data:image/png;base64,'))
  assert.match(await page.locator('#html').textContent(),/<math\b/)
  await rich.getByRole('checkbox').check()
  assert.match(await raw.textContent(),/\[x\] 校对/)
  await rich.locator('strong').evaluate(el => {
    const r = document.createRange(); r.selectNodeContents(el)
    el.closest('[contenteditable]').focus()
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r)
    document.dispatchEvent(new Event('selectionchange'))
  })
  await page.locator('#selected').click()
  assert.equal(await page.locator('#selected').textContent(),'同名')
  await rich.getByRole('heading').click()
  await page.keyboard.press('End')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition',{ text:'shuru', selectionStart:5, selectionEnd:5 })
  await cdp.send('Input.imeSetComposition',{ text:'输入', selectionStart:2, selectionEnd:2 })
  await cdp.send('Input.insertText',{ text:'输入' })
  await page.waitForFunction(()=>document.querySelector('#raw').textContent.includes('# 标题输入'))
  assert.equal((await raw.textContent()).split('输入').length,2)
  await page.keyboard.press('Control+z')
  await page.waitForFunction(()=>!document.querySelector('#raw').textContent.includes('输入'))
  await page.keyboard.press('Control+Shift+z')
  await page.waitForFunction(()=>document.querySelector('#raw').textContent.includes('输入'))
  await page.locator('#mode').click()
  const field = page.getByRole('textbox',{name:'Markdown 源码'})
  assert.match(await field.inputValue(),/^# 标题输入/)
  await field.fill('# 源码模式导出\n\n```mermaid\nflowchart TD\n  X-->Y\n```')
  await page.locator('#html').click()
  await page.waitForFunction(()=>document.querySelector('#html').textContent.includes('源码模式导出') && document.querySelector('#html').textContent.includes('data:image/png;base64,'))
  await field.fill('## 改稿\n\n文本')
  await page.locator('#mode').click()
  await rich.getByRole('heading',{name:'改稿'}).waitFor()
  await rich.getByText('文本').click()
  await page.keyboard.press('End')
  await rich.evaluate(el => {
    const data = new DataTransfer()
    data.items.add(new File(['png'], 'a.png',{ type:'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste',{ clipboardData:data,bubbles:true,cancelable:true }))
  })
  await rich.getByRole('img',{name:'a.png'}).waitFor({state:'attached'})
  assert.ok((await rich.getByRole('img',{name:'a.png'}).getAttribute('src')).startsWith('/api/asset?path='))
  await page.waitForFunction(()=>document.querySelector('#raw').textContent.includes('a.png'))
  assert.match(await raw.textContent(),/!\[a.png\]\(/)
  await page.locator('#html').click()
  await page.waitForFunction(()=>document.querySelector('#html').textContent.includes('<h2>改稿</h2>'))
  assert.match(await page.locator('#html').textContent(),/<h2>改稿<\/h2>/)
  assert.deepEqual(errors,[])
  console.log('Editor browser checks passed: rich rendering, task toggle, KaTeX, Mermaid, repeated selection, Chinese IME composition, undo/redo, source sync, image paste, export HTML.')
} finally {
  await server.waitForRequestsIdle()
  await browser?.close()
  await server.close()
}
