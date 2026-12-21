// Stockage des fiches de révision dans Render Key Value (Redis).
// Arborescence : matières -> chapitres -> fiches (fichiers).

const { randomUUID } = require('node:crypto');

const SUBJECTS = 'jfs:fiches:subjects';
const CHAPTERS = 'jfs:fiches:chapters';
const SHEETS = 'jfs:fiches:sheets';
const fileKey = (id) => `jfs:fiches:file:${id}`;

const MAX_FILE_BYTES = 2.5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'txt', 'md', 'docx', 'pptx', 'xlsx']);
const MIME_BY_EXTENSION = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function cleanName(value, max = 90) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function newId() {
  return randomUUID().replace(/-/g, '').slice(0, 12);
}

function extensionOf(filename) {
  const match = /\.([a-z0-9]+)$/i.exec(String(filename || ''));
  return match ? match[1].toLowerCase() : '';
}

function safeFilename(filename) {
  return String(filename || 'fiche')
    .replace(/[\\/:*?"<>|\r\n]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'fiche';
}

async function readAll(redis) {
  const [subjectsRaw, chaptersRaw, sheetsRaw] = await Promise.all([
    redis.hGetAll(SUBJECTS),
    redis.hGetAll(CHAPTERS),
    redis.hGetAll(SHEETS),
  ]);
  const parse = (raw) => {
    const out = [];
    for (const [id, value] of Object.entries(raw || {})) {
      try { out.push({ id, ...JSON.parse(value) }); } catch (_) {}
    }
    return out;
  };
  return { subjects: parse(subjectsRaw), chapters: parse(chaptersRaw), sheets: parse(sheetsRaw) };
}

async function getTree(redis) {
  const { subjects, chapters, sheets } = await readAll(redis);
  const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'fr');
  return subjects.sort(byName).map((subject) => ({
    id: subject.id,
    name: subject.name,
    chapters: chapters
      .filter((chapter) => chapter.subjectId === subject.id)
      .sort(byName)
      .map((chapter) => ({
        id: chapter.id,
        name: chapter.name,
        sheets: sheets
          .filter((sheet) => sheet.chapterId === chapter.id)
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
          .map((sheet) => ({
            id: sheet.id,
            title: sheet.title,
            filename: sheet.filename,
            mime: sheet.mime,
            size: sheet.size,
            createdAt: sheet.createdAt,
          })),
      })),
  }));
}

async function addSubject(redis, name) {
  const clean = cleanName(name, 80);
  if (!clean) throw new Error('Nom de matière obligatoire.');
  const id = newId();
  await redis.hSet(SUBJECTS, id, JSON.stringify({ name: clean, createdAt: new Date().toISOString() }));
  return id;
}

async function addChapter(redis, subjectId, name) {
  const clean = cleanName(name, 90);
  if (!clean) throw new Error('Nom de chapitre obligatoire.');
  const subject = await redis.hGet(SUBJECTS, String(subjectId || ''));
  if (!subject) throw new Error('Matière introuvable.');
  const id = newId();
  await redis.hSet(CHAPTERS, id, JSON.stringify({ subjectId, name: clean, createdAt: new Date().toISOString() }));
  return id;
}

async function addSheet(redis, { subjectId, chapterId, title, filename, buffer }) {
  const cleanTitle = cleanName(title, 100);
  if (!cleanTitle) throw new Error('Titre de la fiche obligatoire.');
  if (!buffer || !buffer.length) throw new Error('Fichier manquant.');
  if (buffer.length > MAX_FILE_BYTES) throw new Error('Fichier trop volumineux (max 2,5 Mo).');

  const subject = await redis.hGet(SUBJECTS, String(subjectId || ''));
  if (!subject) throw new Error('Matière introuvable.');
  const chapterRaw = await redis.hGet(CHAPTERS, String(chapterId || ''));
  if (!chapterRaw) throw new Error('Chapitre introuvable.');
  let chapter;
  try { chapter = JSON.parse(chapterRaw); } catch (_) { throw new Error('Chapitre invalide.'); }
  if (chapter.subjectId !== subjectId) throw new Error('Le chapitre ne correspond pas à la matière.');

  const ext = extensionOf(filename);
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error('Format non autorisé (PDF, image, TXT, MD, DOCX, PPTX, XLSX).');
  }

  const { sheets } = await readAll(redis);
  const used = sheets.reduce((sum, sheet) => sum + (Number(sheet.size) || 0), 0);
  if (used + buffer.length > MAX_TOTAL_BYTES) {
    throw new Error('Stockage plein (20 Mo). Supprime d’anciennes fiches.');
  }

  const id = newId();
  const meta = {
    subjectId,
    chapterId,
    title: cleanTitle,
    filename: safeFilename(filename),
    mime: MIME_BY_EXTENSION[ext] || 'application/octet-stream',
    size: buffer.length,
    createdAt: new Date().toISOString(),
  };
  await redis.hSet(SHEETS, id, JSON.stringify(meta));
  await redis.set(fileKey(id), buffer.toString('base64'));
  return id;
}

async function deleteSheet(redis, id) {
  await redis.hDel(SHEETS, String(id || ''));
  await redis.del(fileKey(String(id || '')));
}

async function deleteChapter(redis, id) {
  const { sheets } = await readAll(redis);
  for (const sheet of sheets.filter((item) => item.chapterId === id)) {
    await deleteSheet(redis, sheet.id);
  }
  await redis.hDel(CHAPTERS, String(id || ''));
}

async function deleteSubject(redis, id) {
  const { chapters, sheets } = await readAll(redis);
  for (const sheet of sheets.filter((item) => item.subjectId === id)) {
    await deleteSheet(redis, sheet.id);
  }
  for (const chapter of chapters.filter((item) => item.subjectId === id)) {
    await redis.hDel(CHAPTERS, chapter.id);
  }
  await redis.hDel(SUBJECTS, String(id || ''));
}

async function getFile(redis, id) {
  const raw = await redis.hGet(SHEETS, String(id || ''));
  if (!raw) return null;
  let meta;
  try { meta = JSON.parse(raw); } catch (_) { return null; }
  const base64 = await redis.get(fileKey(String(id)));
  if (!base64) return null;
  return { meta, buffer: Buffer.from(base64, 'base64') };
}

module.exports = {
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  getTree,
  addSubject,
  addChapter,
  addSheet,
  deleteSubject,
  deleteChapter,
  deleteSheet,
  getFile,
};
