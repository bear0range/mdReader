import { type Node as PMNode, DOMSerializer } from 'prosemirror-model';
import type { EditorView, NodeView } from 'prosemirror-view';
import katex from 'katex';
import { assetURL, schema } from './markdown';

type Position = () => number | undefined;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  return element;
}
function tex(target: HTMLElement, value: string, displayMode: boolean) {
  katex.render(value, target, {
    displayMode,
    throwOnError: false,
    trust: false,
    output: 'htmlAndMathml',
    maxSize: 30,
  });
}

let mermaidSequence = 0;
let diagrams: Promise<(typeof import('mermaid'))['default']> | undefined;
function loadDiagrams() {
  return (diagrams ??= import('mermaid')
    .then(({ default: mermaid }) => {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        suppressErrorRendering: true,
        maxTextSize: 50000,
        flowchart: { htmlLabels: false },
      });
      return mermaid;
    })
    .catch((err) => {
      diagrams = undefined;
      throw err;
    }));
}

function codeNode(node: PMNode, view: EditorView, getPos: Position): NodeView {
  const math = node.type.name === 'display_math';
  const diagram = !math && /^mermaid(?:\s|$)/i.test(node.attrs.params);
  const previewable = math || diagram;
  const dom = el('div', 'md-code-frame');
  const pre = el('pre'),
    contentDOM = el('code');
  pre.append(contentDOM);
  const preview = el('div', 'md-block-preview');
  const toggle = el('button', 'md-block-toggle');
  const tools = el('div', 'md-code-tools');
  tools.contentEditable = preview.contentEditable = 'false';
  const label = el('span');
  label.textContent = math ? 'KaTeX' : diagram ? 'Mermaid' : node.attrs.params || 'Code';
  tools.append(label);
  dom.append(tools);
  let current = node;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let editing = !previewable || !node.textContent;
  const updateMode = () => {
    pre.hidden = !editing;
    preview.hidden = editing;
    toggle.textContent = editing ? '查看预览' : '编辑源码';
    toggle.setAttribute('aria-expanded', String(editing));
  };
  const render = () => {
    const ticket = ++generation;
    clearTimeout(timer);
    if (math) {
      tex(preview, current.textContent, true);
      return;
    }
    if (!diagram) return;
    preview.textContent = '正在绘制图表…';
    const source = current.textContent;
    timer = setTimeout(async () => {
      try {
        const mermaid = await loadDiagrams();
        if (ticket !== generation) return;
        const { svg } = await mermaid.render('moye-diagram-' + ++mermaidSequence, source);
        if (ticket === generation) preview.innerHTML = svg;
      } catch {
        if (ticket === generation) preview.textContent = '图表未能渲染，请检查 Mermaid 源码。';
      }
    }, 80);
  };
  if (previewable) {
    toggle.type = 'button';
    toggle.onclick = () => {
      editing = !editing;
      updateMode();
      const pos = getPos();
      if (editing && pos != null) {
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1)));
        view.focus();
      }
    };
    tools.append(toggle);
    dom.append(preview);
    updateMode();
    render();
  }
  dom.append(pre);
  return {
    dom,
    contentDOM,
    update(next) {
      if (next.type !== current.type || next.attrs.params !== current.attrs.params) return false;
      const changed = next.textContent !== current.textContent;
      current = next;
      if (changed && previewable) render();
      return true;
    },
    stopEvent: (event) => tools.contains(event.target as Node),
    ignoreMutation: (mutation) =>
      mutation.type !== 'selection' && !contentDOM.contains(mutation.target),
    destroy() {
      generation++;
      clearTimeout(timer);
    },
  };
}
import { TextSelection } from 'prosemirror-state';

function editorBreak(): NodeView {
  const dom = el('span', 'md-editor-break'),
    marker = el('span', 'md-break-mark');
  marker.setAttribute('aria-hidden', 'true');
  const br = el('br');
  br.dataset.softBreak = '';
  dom.append(br, marker);
  return { dom };
}
export function editorNodeViews(docKey: string) {
  return {
    soft_break: editorBreak,
    hard_break: editorBreak,
    display_math: codeNode,
    code_block: codeNode,
    ordered_list(node: PMNode): NodeView {
      const dom = el('ol');
      const update = (list: PMNode) => {
        if (list.type !== node.type) return false;
        dom.start = list.attrs.order;
        dom.dataset.tight = String(list.attrs.tight);
        // Native ordinals hang outside <li>. Reserve room for the widest
        // label, including when inserting an item crosses a digit boundary.
        const last = list.attrs.order + list.childCount - 1;
        dom.style.setProperty('--md-ordinal-width', String(last).length + 'ch');
        return true;
      };
      update(node);
      return { dom, contentDOM: dom, update };
    },
    inline_math(node: PMNode, view: EditorView, getPos: Position): NodeView {
      const dom = el('span', 'md-inline-math');
      dom.contentEditable = 'false';
      dom.title = '双击编辑公式';
      dom.dataset.tex = node.attrs.tex;
      tex(dom, node.attrs.tex, false);
      dom.ondblclick = () => {
        const pos = getPos();
        if (pos == null) return;
        const value = '$' + node.attrs.tex + '$';
        const tr = view.state.tr.insertText(value, pos, pos + node.nodeSize);
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos, pos + value.length)));
        view.focus();
      };
      return { dom, ignoreMutation: () => true };
    },
    list_item(node: PMNode, view: EditorView, getPos: Position): NodeView {
      const dom = el('li'),
        contentDOM = el('div', 'md-item-body');
      if (node.attrs.checked !== null) {
        dom.dataset.checked = String(node.attrs.checked);
        const button = el('input');
        button.type = 'checkbox';
        button.contentEditable = 'false';
        button.checked = node.attrs.checked;
        button.setAttribute('aria-label', '标记任务完成');
        button.onmousedown = (e) => e.preventDefault();
        button.onclick = () => {
          const pos = getPos();
          if (pos !== undefined)
            view.dispatch(
              view.state.tr.setNodeMarkup(pos, undefined, { checked: !node.attrs.checked }),
            );
        };
        dom.append(button);
      }
      dom.append(contentDOM);
      return { dom, contentDOM, stopEvent: (e) => (e.target as HTMLElement).tagName === 'INPUT' };
    },
    image(node: PMNode): NodeView {
      const url = assetURL(node.attrs.src, docKey);
      if (!url) {
        const placeholder = el('span', 'md-image-placeholder');
        placeholder.textContent = '图片 · ' + (node.attrs.alt || node.attrs.src);
        placeholder.title = '外部图片地址：' + node.attrs.src;
        return { dom: placeholder };
      }
      const img = el('img');
      img.src = url;
      img.alt = node.attrs.alt || '';
      img.title = node.attrs.title || '';
      img.loading = 'lazy';
      return { dom: img };
    },
  };
}

function mathML(texSource: string, displayMode: boolean) {
  const element = el(displayMode ? 'div' : 'span');
  katex.render(texSource, element, {
    displayMode,
    output: 'mathml',
    throwOnError: false,
    trust: false,
    maxSize: 30,
  });
  return element.querySelector('math') ?? element;
}

async function diagramPNG(markup: string) {
  const xml = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const svg = xml.documentElement;
  if (svg.localName !== 'svg') throw new Error('图表导出失败：无效的 SVG。');
  // SVG is rendered as a static image. Preserve text labels from HTML-based diagrams
  // using native SVG text so Chrome permits drawing the image onto a readable canvas.
  for (const foreign of svg.querySelectorAll('foreignObject')) {
    const label = xml.createElementNS('http://www.w3.org/2000/svg', 'text');
    label.textContent = foreign.textContent;
    label.setAttribute('x', foreign.getAttribute('x') || '0');
    label.setAttribute('y', String(Number(foreign.getAttribute('y') || 0) + 15));
    foreign.replaceWith(label);
  }
  svg
    .querySelectorAll('script,image,iframe,audio,video,animate,set,animateTransform')
    .forEach((n) => n.remove());
  for (const element of [svg, ...svg.querySelectorAll('*')]) {
    for (const attr of Array.from(element.attributes)) {
      if (/^on/i.test(attr.name) || (attr.localName === 'href' && !attr.value.startsWith('#')))
        element.removeAttributeNode(attr);
    }
    if (element.localName === 'style')
      element.textContent = (element.textContent || '').replace(
        /@import[^;]*;|url\(\s*['"]?(?!#)[^)]*\)/gi,
        '',
      );
  }
  const box = (svg.getAttribute('viewBox') ?? '').split(/[ ,]+/).map(Number);
  const width = box[2] || Number.parseFloat(svg.getAttribute('width') || '') || 640;
  const height = box[3] || Number.parseFloat(svg.getAttribute('height') || '') || 360;
  const scale = Math.min(2, 4096 / width, 4096 / height);
  const canvas = el('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  svg.removeAttribute('style');
  svg.setAttribute('width', String(canvas.width));
  svg.setAttribute('height', String(canvas.height));
  const image = el('img');
  image.src =
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(new XMLSerializer().serializeToString(svg));
  await image.decode();
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器无法创建图表画布。');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0);
  return canvas.toDataURL('image/png');
}

export async function htmlForExport(doc: PMNode, docKey: string, view?: EditorView | null) {
  const standard = DOMSerializer.fromSchema(schema);
  const previews = view
    ? [...view.dom.querySelectorAll('.md-code-frame')].map(
        (frame) => frame.querySelector('.md-block-preview svg')?.outerHTML,
      )
    : [];
  let code = 0;
  const figures: { element: HTMLImageElement; svg?: string; source: string }[] = [];
  const serializer = new DOMSerializer(
    {
      ...standard.nodes,
      image: (node) => {
        const src = assetURL(node.attrs.src, docKey);
        return src
          ? ['img', { src, alt: node.attrs.alt || '' }]
          : ['span', node.attrs.alt || node.attrs.src];
      },
      inline_math: (node) => mathML(node.attrs.tex, false),
      display_math: (node) => {
        code++;
        return mathML(node.textContent, true);
      },
      code_block: (node) => {
        const svg = previews[code++];
        if (/^mermaid(?:\s|$)/i.test(node.attrs.params)) {
          const element = el('img');
          element.alt = 'Mermaid 图表';
          figures.push({ element, svg, source: node.textContent });
          return element;
        }
        return ['pre', ['code', node.textContent]];
      },
      list_item: (node) => {
        if (node.attrs.checked === null) return ['li', 0];
        const li = el('li'),
          contents = el('div');
        const checkbox = el('input');
        checkbox.type = 'checkbox';
        checkbox.disabled = true;
        if (node.attrs.checked) checkbox.setAttribute('checked', '');
        li.append(checkbox, contents);
        return { dom: li, contentDOM: contents };
      },
    },
    standard.marks,
  );
  const container = el('article');
  container.append(serializer.serializeFragment(doc.content));
  for (const figure of figures) {
    try {
      const svg =
        figure.svg ??
        (await (await loadDiagrams()).render('moye-export-' + ++mermaidSequence, figure.source))
          .svg;
      figure.element.src = await diagramPNG(svg);
    } catch {
      throw new Error('Mermaid 图表导出失败。请检查图表源码后重试。');
    }
  }
  return container.innerHTML;
}
