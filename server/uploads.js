import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from './config.js';

export const UPLOAD_DIR = path.join(env.dataDir, 'uploads');
export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;
const EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function hasMagic(buffer, mime) {
  if (mime === 'image/jpeg') {
    return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buffer.length > 8 &&
      buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    );
  }
  if (mime === 'image/webp') {
    return (
      buffer.length > 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function savePhoto(dataUrl) {
  if (typeof dataUrl !== 'string') throw new Error('Фото не получено.');
  const match = DATA_URL.exec(dataUrl);
  if (!match) throw new Error('Поддерживаются только JPEG, PNG и WebP.');
  const [, mime, base64] = match;

  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0) throw new Error('Файл фото пустой.');
  if (buffer.length > UPLOAD_MAX_BYTES) {
    throw new Error(`Фото больше ${Math.round(UPLOAD_MAX_BYTES / (1024 * 1024))} МБ.`);
  }
  if (!hasMagic(buffer, mime)) throw new Error('Файл не похож на изображение.');

  const id = crypto.randomUUID();
  fs.writeFileSync(path.join(UPLOAD_DIR, `${id}.${EXTENSIONS[mime]}`), buffer);
  return { id, mime, bytes: buffer.length };
}

export function uploadFilePath(upload) {
  const ext = EXTENSIONS[upload?.mime];
  if (!ext) return null;
  return path.join(UPLOAD_DIR, `${upload.id}.${ext}`);
}

export function removePhotoFile(upload) {
  const file = uploadFilePath(upload);
  if (!file) return;
  try {
    fs.unlinkSync(file);
  } catch {
    /* файла уже нет — ничего страшного */
  }
}
