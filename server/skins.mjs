import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { builtInSkins } from '../src/skins/catalog.ts';
import schema from '../public/skins/schema-v1.json' with { type: 'json' };
import { validateSkinArt } from './skin-art.mjs';

const builtIns = new Set(builtInSkins.map((skin) => skin.id));
const initialId = 'moye-classic';
const maxLibraryBytes = 16 * 1024 * 1024;
export const maxSkinUploadBytes = 1536 * 1024;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function checkFields(value, allowed, required, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, label + '格式无效');
  for (const key of required) {
    if (!Object.hasOwn(value, key)) fail(400, label + '缺少 ' + key);
  }
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    fail(400, label + '包含未支持的字段');
}

// The public v1 schema is also the server's allowlist. Interpret only the simple
// property/object/enum constraints used in this fixed, bundled schema.
function validateField(value, rule, name) {
  if (rule.$ref) return validateField(value, schema.$defs[rule.$ref.split('/').at(-1)], name);
  if (rule === schema.properties.art) return validateSkinArt(value);
  if (rule.const !== undefined && value !== rule.const)
    fail(400, name + ' 仅支持版本 ' + rule.const);
  if (rule.enum && !rule.enum.includes(value)) fail(400, name + ' 选项无效');
  if (rule.type === 'string') {
    if (
      typeof value !== 'string' ||
      (rule.maxLength && [...value].length > rule.maxLength) ||
      (rule.minLength && [...value].length < rule.minLength) ||
      (rule.pattern && !new RegExp(rule.pattern, 'u').test(value))
    )
      fail(400, name + ' 文本长度或格式无效');
  }
  if (rule.type === 'object') {
    const keys = rule.propertyNames?.enum ?? Object.keys(rule.properties);
    checkFields(value, keys, rule.required ?? [], name);
    for (const key of Object.keys(value)) {
      validateField(
        value[key],
        rule.properties?.[key] ?? rule.additionalProperties,
        name + '.' + key,
      );
    }
  }
}

export function validateSkin(skin) {
  validateField(skin, schema, '皮肤清单');
}

// Separate native launchers can host separate HTTP services. Transactions keep
// selection and imports consistent even if another window writes or exits mid-save.
export function skinLibrary(dataDir, method, body = {}) {
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) fail(405, '请求方法无效');
  if (method === 'POST') validateSkin(body);
  if (method === 'PATCH') {
    checkFields(body, ['selected', 'motionEnabled'], [], '外观设置');
    if (!Object.keys(body).length) fail(400, '缺少外观设置');
    if ('selected' in body && typeof body.selected !== 'string') fail(400, '皮肤 ID 无效');
    if ('motionEnabled' in body && typeof body.motionEnabled !== 'boolean')
      fail(400, '动效开关无效');
  }
  if (method === 'DELETE') {
    checkFields(body, ['id'], ['id'], '删除请求');
    if (typeof body.id !== 'string') fail(400, '皮肤 ID 无效');
  }
  const db = new DatabaseSync(path.join(dataDir, 'skins-v1.sqlite'), { timeout: 3000 });
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS library (
        id TEXT PRIMARY KEY, manifest TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS appearance (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), selected TEXT NOT NULL, motion INTEGER NOT NULL
      );`);
    db.exec(method === 'GET' ? 'BEGIN' : 'BEGIN IMMEDIATE');
    const prefs = db.prepare('SELECT selected, motion FROM appearance WHERE singleton=1').get() ?? {
      selected: initialId,
      motion: 1,
    };
    if (method === 'POST') {
      if (builtIns.has(body.id) || db.prepare('SELECT 1 FROM library WHERE id=?').get(body.id))
        fail(409, '已有同 ID 的皮肤。请为新皮肤更改 ID，或先移除已有的自定义皮肤。');
      const manifest = JSON.stringify(body);
      const { count, size } = db
        .prepare(
          'SELECT count(*) AS count, coalesce(sum(length(CAST(manifest AS BLOB))),0) AS size FROM library',
        )
        .get();
      if (count >= 64 || size + Buffer.byteLength(manifest) > maxLibraryBytes)
        fail(413, '自定义皮肤库已满，请先移除不再使用的皮肤');
      db.prepare('INSERT INTO library(id,manifest) VALUES(?,?)').run(body.id, manifest);
      prefs.selected = body.id;
    }
    if (method === 'DELETE') {
      if (builtIns.has(body.id)) fail(409, '内置皮肤始终保留');
      if (!db.prepare('DELETE FROM library WHERE id=?').run(body.id).changes)
        fail(404, '此皮肤不存在');
      if (prefs.selected === body.id) prefs.selected = initialId;
    }
    if (method === 'PATCH') {
      if ('selected' in body) {
        if (
          !builtIns.has(body.selected) &&
          !db.prepare('SELECT 1 FROM library WHERE id=?').get(body.selected)
        )
          fail(404, '此皮肤不存在');
        prefs.selected = body.selected;
      }
      if ('motionEnabled' in body) prefs.motion = Number(body.motionEnabled);
    }
    if (method !== 'GET')
      db.prepare('INSERT OR REPLACE INTO appearance(singleton,selected,motion) VALUES(1,?,?)').run(
        prefs.selected,
        prefs.motion,
      );
    const custom = db
      .prepare('SELECT manifest FROM library ORDER BY rowid')
      .all()
      .map((row) => JSON.parse(row.manifest));
    db.exec('COMMIT');
    return { selected: prefs.selected, motionEnabled: Boolean(prefs.motion), custom };
  } catch (error) {
    if ((error.errcode & 255) === 5) fail(503, '另一窗口正在保存外观设置，请稍后重试');
    throw error;
  } finally {
    // Closing an uncommitted transaction automatically rolls it back.
    db.close();
  }
}
