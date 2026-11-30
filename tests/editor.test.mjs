import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from 'prosemirror-state';
import { SourceText } from '../src/editor/source.ts';
import {
  assetURL,
  getDocumentHeadings,
  parser,
  readMarkdown,
  selectionRange,
  serializer,
  writeMarkdown,
} from '../src/editor/markdown.ts';

test('BASIC editor parses GFM tasks, table alignment, nested lists, KaTeX and Mermaid without losing semantics', () => {
  const md =
    '# 基础\n\n- [ ] 写初稿\n- [x] **验证**\n  - 子项\n\n| a | b |\n| :- | -: |\n| ~~~ | 1 \\| 2 |\n\n行内 $x^2$ 与 ~~删除~~\n\n$$\n\\sqrt{x}\n$$\n\n```mermaid\nflowchart LR\n  A-->B\n```';
  const state = readMarkdown(md);
  const list = state.doc.child(1);
  assert.equal(list.firstChild.attrs.checked, false);
  assert.equal(list.lastChild.attrs.checked, true);
  assert.equal(state.doc.child(2).firstChild.firstChild.attrs.align, 'left');
  assert.equal(state.doc.child(2).lastChild.lastChild.textContent, '1 | 2');
  assert.equal(state.doc.child(4).type.name, 'display_math');
  assert.equal(state.doc.child(5).attrs.params, 'mermaid');
  assert.deepEqual(parser.parse(serializer.serialize(state.doc)).toJSON(), state.doc.toJSON());
});
test('BASIC editing one paragraph preserves surrounding source bytes, definitions, CRLF and trailing newline', () => {
  const source =
    ' [x]: https://example.org\r\n\r\nTitle\r\n=====\r\n\r\n草稿\r\n\r\n* link [文档][x]\r\n';
  const old = readMarkdown(source);
  const tr = EditorState.create({ doc: old.doc }).tr.insertText(
    '新',
    old.doc.firstChild.nodeSize + 1,
  );
  const next = writeMarkdown(old, tr.doc);
  assert.equal(next.source, source.replace('草稿', '新草稿'));
  assert.equal(next.blocks[2].start, next.source.indexOf('* link'));
});
test('BASIC inserting/deleting blocks round trips with leading and trailing unchanged blocks', () => {
  const source = '# 标题\n\n段落\n';
  let snap = readMarkdown(source);
  const state = EditorState.create({ doc: snap.doc });
  const tr = state.tr.insert(snap.doc.firstChild.nodeSize, parser.parse('## 插入').content);
  snap = writeMarkdown(snap, tr.doc);
  assert.deepEqual(parser.parse(snap.source).toJSON(), tr.doc.toJSON());
  const remove = EditorState.create({ doc: tr.doc }).tr.delete(
    tr.doc.firstChild.nodeSize,
    tr.doc.firstChild.nodeSize + tr.doc.child(1).nodeSize,
  );
  snap = writeMarkdown(snap, remove.doc);
  assert.deepEqual(parser.parse(snap.source).toJSON(), remove.doc.toJSON());
});
test('SECTION-4 editor returns source offsets for the second occurrence with original formatting', () => {
  for (const original of [
    '# 标题\n\n- 同名\n- 同名',
    '标题\n===\n\n**同名**，再写 __同名__',
    '# 标题\n\n| 列 |\n|---|\n| 同名同名 |',
  ]) {
    const s = readMarkdown(original);
    let pos = 0;
    s.doc.descendants((node, at) => {
      if (node.isText && node.text.includes('同名')) pos = at + node.text.lastIndexOf('同名');
    });
    const r = selectionRange(s, pos, pos + 2);
    assert.ok(r);
    assert.equal(r.start, original.lastIndexOf('同名'));
    assert.equal(original.slice(r.start, r.end), '同名');
  }
});
test('BASIC local asset resolution confines relative URLs and disables remote resources', () => {
  assert.equal(
    assetURL('../assets/图%201.png', '笔记/今日.md'),
    '/api/asset?path=' + encodeURIComponent('assets/图 1.png'),
  );
  for (const path of [
    'https://example.com/i.png',
    '//example.com/a',
    '../image.png',
    'file:///etc/passwd',
    'data:image/svg+xml,abc',
    '%ZZ',
  ])
    assert.equal(assetURL(path, 'doc.md'), null);
});
test('BASIC 1,000 sections: edit preserves the rest of a large document', (t) => {
  const source = Array.from(
    { length: 1000 },
    (_, i) => '## 第 ' + i + ' 节\n\n' + '中文正文与 English '.repeat(10),
  ).join('\n\n');
  const started = performance.now();
  const snap = readMarkdown(source);
  const parsedMs = performance.now() - started;
  const tick = performance.now();
  const tr = EditorState.create({ doc: snap.doc }).tr.insertText('新', 1);
  assert.equal(writeMarkdown(snap, tr.doc).source, source.replace('## 第', '## 新第'));
  t.diagnostic(
    'characters=' +
      source.length +
      ', parseMs=' +
      parsedMs.toFixed(1) +
      ', editMs=' +
      (performance.now() - tick).toFixed(1),
  );
});

test('B05 outline has the same top-level headings as the editable document, ignoring nested quotes and fences', () => {
  const source =
    '# 标题\r\n\r\n> # 引用中的例子\n\n```md\n# Markdown 源码\n```\n\n$$\n# 公式内容\n$$\n\n末尾 *小节*\n------';
  assert.deepEqual(getDocumentHeadings(source), [
    { level: 1, text: '标题' },
    { level: 2, text: '末尾 小节' },
  ]);
});
test('BASIC textarea offsets and edits preserve CRLF, LF, legacy CR and repeated adjacent lines', () => {
  const text = new SourceText('一\r\n二\n\n二\r\n末\r尾');
  for (let index = 0; index <= text.display.length; index++) {
    assert.equal(text.toDisplay(text.toRaw(index)), index);
  }
  const second = text.display.lastIndexOf('二');
  const changed = text.display.slice(0, second) + '目标\n新增' + text.display.slice(second + 1);
  assert.equal(text.edit(changed, second + 5), '一\r\n二\n\n目标\r\n新增\r\n末\r尾');
  const duplicate = new SourceText('一\r\n\n二');
  assert.equal(duplicate.edit('一\n二', 1), '一\n二');
  assert.equal(duplicate.edit('一\n二', 2), '一\r\n二');
});

test('Blank editing paragraphs, soft line breaks and file endings survive a fresh parse', async () => {
  const fresh = await import('../src/editor/markdown.ts?independent-parser');
  const s = readMarkdown('\r\n甲\r\n乙\r\n\r\n\r\n丙\r\n\r\n');
  assert.deepEqual(
    s.blocks.map((b) => b.node.textContent),
    ['', '甲乙', '', '丙', ''],
  );
  assert.equal(s.doc.child(1).child(1).type.name, 'soft_break');
  const changed = EditorState.create({ doc: s.doc }).tr.insertText('起', 1);
  const next = writeMarkdown(s, changed.doc);
  assert.equal(next.source, '起\r\n\r\n甲\r\n乙\r\n\r\n\r\n丙\r\n\r\n');
  assert.deepEqual(fresh.readMarkdown(next.source).doc.toJSON(), next.doc.toJSON());
  let blank = readMarkdown('');
  for (let i = 0; i < 3; i++) {
    const tr = EditorState.create({ doc: blank.doc }).tr.split(blank.doc.content.size - 1);
    blank = writeMarkdown(blank, tr.doc);
    assert.deepEqual(fresh.readMarkdown(blank.source).doc.toJSON(), tr.doc.toJSON());
  }
  assert.equal(blank.source, '\n\n\n');
});
