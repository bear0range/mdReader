import sanitize from 'sanitize-html';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const mathTags =
  'math semantics annotation mrow mtext mspace mi mn mo ms mfrac msqrt mroot mstyle merror mpadded mphantom mfenced menclose msub msup msubsup munder mover munderover mmultiscripts mtable mtr mtd mlabelledtr maligngroup malignmark'.split(
    ' ',
  );
const fail = (status, msg) => {
  throw Object.assign(new Error(msg), { status });
};
function execute(file, args, timeout = 60000) {
  return new Promise((done, reject) => {
    const child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let diagnostic = '';
    child.stderr.on('data', (b) => {
      diagnostic = (diagnostic + b).slice(-1000);
    });
    const timer = setTimeout(() => child.kill(), timeout);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) done();
      else reject(Error('转换进程退出 ' + code + ' ' + diagnostic));
    });
  });
}
const css = `
  @page { size: A4; margin: 18mm; }
  body { max-width: 800px; margin: auto; padding: 24px; color: #25282c; font: 15px/1.75 "Microsoft YaHei", Arial, sans-serif; }
  h1, h2, h3 { line-height: 1.3; break-after: avoid; }
  blockquote, pre, img, table { border-radius: 12px; }
  blockquote { border-left: 3px solid #89958c; margin: 12px 0; padding: 2px 16px; background: #f6f7f6; }
  pre { white-space: pre-wrap; background: #f3f4f3; padding: 12px; }
  img { max-width: 100%; height: auto; }
  table { border: 1px solid #ccc; border-collapse: separate; border-spacing: 0; }
  th, td { padding: 5px 10px; }
  :is(th, td) + :is(th, td) { border-left: 1px solid #ccc; }
  tr + tr > *, table > * + :is(tbody, tfoot) > tr:first-child > * { border-top: 1px solid #ccc; }
  a { color: #28558a; }
`;
export async function makeExport(body, { workspace, root, appDir }) {
  if (!['pdf', 'docx', 'html'].includes(body.format) || typeof body.html !== 'string')
    fail(400, '导出参数无效');
  const assets = new Map();
  let html = sanitize(body.html, {
    allowedTags: [
      ...sanitize.defaults.allowedTags.filter((x) => x !== 'style'),
      'img',
      's',
      'del',
      'input',
      ...mathTags,
    ],
    allowedAttributes: {
      a: ['href', 'title'],
      img: ['src', 'alt'],
      input: ['type', 'checked', 'disabled'],
      math: ['display', 'xmlns'],
      annotation: ['encoding'],
      '*': [
        'mathvariant',
        'stretchy',
        'fence',
        'separator',
        'accent',
        'linethickness',
        'rowspan',
        'colspan',
        'columnalign',
        'displaystyle',
      ],
    },
    allowedSchemes: ['https', 'http', 'mailto', 'data'],
    transformTags: {
      img: (_tag, a) => {
        if (a.src?.startsWith('/api/asset?')) {
          if (assets.size >= 300) fail(413, '单次导出最多支持 300 张图片');
          const id = 'moye-asset-' + assets.size + '-local';
          assets.set(id, a.src);
          return { tagName: 'img', attribs: { src: id, alt: a.alt || '' } };
        }
        if (/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(a.src || ''))
          return { tagName: 'img', attribs: { src: a.src, alt: a.alt || '' } };
        return { tagName: 'span', text: a.alt || '图片', attribs: {} };
      },
      input: (_tag, a) => ({
        tagName: 'span',
        attribs: {},
        text: Object.hasOwn(a, 'checked') ? '☑ ' : '☐ ',
      }),
    },
  });
  let total = 0;
  for (const [id, src] of assets) {
    const url = new URL(src, 'http://localhost');
    if (root) url.searchParams.set('root', root);
    let bytes, mime;
    await workspace.handle(
      { method: 'GET' },
      {
        writeHead(_code, headers) {
          mime = headers['content-type'];
        },
        end(buf) {
          bytes = buf;
        },
      },
      url,
      {},
    );
    total += bytes.length;
    if (total > 64 * 1024 * 1024) fail(413, '导出图片总量过大');
    html = html.replace(
      'src="' + id + '"',
      'src="data:' + mime + ';base64,' + bytes.toString('base64') + '"',
    );
  }
  const title = String(body.name || '文稿').replace(/[<>&"]/g, '');
  const page =
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;;style-src &#39;unsafe-inline&#39;;img-src data:"><title>' +
    title +
    '</title><style>' +
    css +
    '</style></head><body>' +
    html +
    '</body></html>';
  if (body.format === 'html') return Buffer.from(page);
  const dir = await fs.mkdtemp(join(tmpdir(), 'moye-export-'));
  try {
    const input = join(dir, 'document.html'),
      out = join(dir, 'document.' + body.format);
    await fs.writeFile(input, page);
    if (body.format === 'docx') {
      const candidates = [
        process.env.MOYE_PANDOC,
        join(appDir, 'pandoc.exe'),
        resolve('.tools/pandoc/pandoc.exe'),
        'pandoc',
      ].filter(Boolean);
      let ok = false;
      for (const program of candidates) {
        try {
          await execute(program, ['--sandbox', '-f', 'html', '-t', 'docx', '-o', out, input]);
          ok = true;
          break;
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
        }
      }
      if (!ok) fail(503, '请安装 Pandoc 或设置 MOYE_PANDOC');
    } else {
      const programs = [
        process.env.MOYE_BROWSER,
        join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
        join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe'),
        'chromium',
        'google-chrome',
      ].filter(Boolean);
      const { chromium } = await import('playwright-core');
      let browser;
      for (const program of programs) {
        try {
          browser = await chromium.launch({
            executablePath: program,
            headless: true,
            timeout: 20000,
          });
          break;
        } catch (error) {
          if (process.env.MOYE_BROWSER === program) throw error;
        }
      }
      if (!browser) fail(503, '无法启动浏览器，请安装 Edge 或 Chrome，或设置 MOYE_BROWSER');
      try {
        const page = await browser.newPage({ javaScriptEnabled: false });
        await page.goto(pathToFileURL(input).href, { waitUntil: 'load' });
        await page.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true });
      } finally {
        await browser.close();
      }
    }
    return await fs.readFile(out);
  } finally {
    await fs
      .rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      .catch(() => {});
  }
}
