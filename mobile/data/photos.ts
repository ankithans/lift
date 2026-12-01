import type { Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import { act, api, explain, isBake, MONTHS, read, refusal, write, ymd } from './core.ts';

type Pose = 'front' | 'side' | 'back';
const isPose = (v: string): v is Pose => v === 'front' || v === 'side' || v === 'back';
const isPhotoId = (id: string): id is Id<'progressPhotos'> => id.length > 0;

function mimeFor(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.heif')) return 'image/heif';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

function dateLabel(date: string): string {
  const { y, m, d } = ymd(date);
  return `${d} ${MONTHS[m - 1] ?? ''} ${y}`;
}

export const sources: Pick<Sources, 'photosList' | 'photosUpload' | 'photosDelete'> = {
  photosList: ([pose, rev]) =>
    read(rev, api.photos.list, isPose(pose) ? { pose, limit: 60 } : { limit: 60 }, (rows) =>
      rows.map((p) => ({
        id: p._id,
        date: p.date,
        label: dateLabel(p.date),
        pose: p.pose,
        url: p.url ?? '',
        notes: p.notes ?? '',
      })),
    ),

  photosUpload: async ([path, name, date, pose, notes], _store, storage) => {
    if (!isPose(pose)) return { ok: false, error: 'Choose front, side or back.', photoId: '' };
    try {
      const bytes = await storage.fs.readFile(path);
      const buffer = new Uint8Array(bytes).buffer;
      const r = await act(api.photos.add, {
        date,
        pose,
        contentType: mimeFor(name),
        bytes: buffer,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      return { ok: true, error: '', photoId: r.photoId };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message, photoId: '' };
    }
  },

  photosDelete: async ([id]) =>
    isPhotoId(id) ? write(api.photos.remove, { photoId: id }) : refusal('Photo not found.'),
};
