import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { OperationError } from './operations.mjs';

const dimensions = 500;
const imageOptions = { limitInputPixels: 25_000_000 };

export async function decodeProductPhoto(photo) {
  if (photo == null) return photo;
  if (photo.type !== 'image/webp' || typeof photo.bytes !== 'string' ||
      photo.bytes.length > 1_400_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(photo.bytes)) {
    throw new OperationError('product-photo-invalid');
  }
  try {
    const bytes = Buffer.from(photo.bytes, 'base64');
    const image = sharp(bytes, imageOptions);
    const { format, width, height, pages } = await image.metadata();
    if (format !== 'webp' || width !== dimensions || height !== dimensions || (pages ?? 1) !== 1) {
      throw new Error('Unexpected product image dimensions or format');
    }
    // Decode to confirm the actual pixel data is readable before accepting the file.
    await image.raw().toBuffer();
    return bytes;
  } catch {
    throw new OperationError('product-photo-invalid');
  }
}

export function productPhotoFiles(db, directory) {
  const select = db.prepare('SELECT photo_name AS name FROM angular_product_identity WHERE product_id = ?');
  const update = db.prepare(`UPDATE angular_product_identity SET photo_name = ?, photo_type = NULL, photo = NULL
    WHERE product_id = ?`);
  const legacyIds = db.prepare('SELECT product_id AS id FROM angular_product_identity WHERE photo IS NOT NULL');
  const legacyImage = db.prepare('SELECT photo AS bytes FROM angular_product_identity WHERE product_id = ?');
  const isPhotoName = (name) => typeof name === 'string' && /^[0-9a-f-]{36}\.webp$/.test(name);

  function remove(name) {
    if (!isPhotoName(name)) return;
    try {
      unlinkSync(join(directory, name));
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Product photo file could not be removed:', error.code);
    }
  }

  function replace(id, bytes) {
    const previous = select.get(id)?.name;
    const next = bytes ? randomUUID() + '.webp' : null;
    let written = false;
    try {
      if (next) {
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, next), bytes, { flag: 'wx' });
        written = true;
      }
      update.run(next, id);
      return { previous, next };
    } catch (error) {
      if (written || error.code !== 'EEXIST') remove(next);
      throw error;
    }
  }

  async function migrate() {
    for (const { id } of legacyIds.all()) {
      const { bytes } = legacyImage.get(id);
      const normalized = await sharp(bytes, imageOptions).rotate().resize(dimensions, dimensions, {
        fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 },
      }).webp({ quality: 88 }).toBuffer();
      remove(replace(id, normalized).previous);
    }
  }

  function read(id) {
    const name = select.get(id)?.name;
    if (!isPhotoName(name)) return undefined;
    try {
      return { type: 'image/webp', bytes: readFileSync(join(directory, name)) };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    }
  }

  return { replace, remove, migrate, read };
}
