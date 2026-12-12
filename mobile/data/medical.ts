import type { Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import { api, read, refusal, write } from './core.ts';

type Kind = 'lab' | 'injury' | 'note';
type Flag = 'low' | 'normal' | 'high';
type Severity = 'mild' | 'moderate' | 'severe';
type Status = 'active' | 'recovering' | 'resolved';

const isKind = (v: string): v is Kind => v === 'lab' || v === 'injury' || v === 'note';
const isFlag = (v: string): v is Flag => v === 'low' || v === 'normal' || v === 'high';
const isSeverity = (v: string): v is Severity => v === 'mild' || v === 'moderate' || v === 'severe';
const isStatus = (v: string): v is Status => v === 'active' || v === 'recovering' || v === 'resolved';
const isRecordId = (id: string): id is Id<'healthRecords'> => id.length > 0;

const KIND_LABELS: Record<Kind, string> = {
  lab: 'Bloodwork',
  injury: 'Injury',
  note: 'Medical note',
};

export const sources: Pick<Sources, 'medicalList' | 'medicalAdd' | 'medicalUpdateStatus' | 'medicalDelete'> = {
  medicalList: ([kind, rev]) =>
    read(rev, api.medical.list, isKind(kind) ? { kind, limit: 100 } : { limit: 100 }, (rows) =>
      rows.map((r) => ({
        id: r._id,
        kind: r.kind,
        kindLabel: KIND_LABELS[r.kind],
        date: r.date,
        title: r.title,
        provider: r.provider ?? '',
        bodyPart: r.bodyPart ?? '',
        severity: r.severity ?? '',
        injuryStatus: r.injuryStatus ?? 'active',
        notes: r.notes ?? '',
        labs: r.labValues.map((lv, idx) => ({
          key: `${r._id}-${idx}`,
          marker: lv.marker,
          value: `${lv.value}${lv.unit ? ` ${lv.unit}` : ''}`,
          refRange: lv.refRange ?? '',
          flag: lv.flag ?? '',
        })),
      })),
    ),

  medicalAdd: async ([
    kind,
    date,
    title,
    provider,
    bodyPart,
    severity,
    status,
    notes,
    marker,
    val,
    unit,
    ref,
    flag,
  ]) => {
    if (!isKind(kind)) return refusal('Pick bloodwork, injury or note.');
    const day = new Date(`${date}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(day.getTime()) || !day.toISOString().startsWith(date)) {
      return refusal('Enter a valid date in YYYY-MM-DD format.');
    }
    if (title.length > 200) return refusal('Shorten the title to 200 characters or fewer.');
    if (provider.length > 160) return refusal('Shorten the provider to 160 characters or fewer.');
    if (notes.length > 4000) return refusal('Shorten the notes to 4,000 characters or fewer.');
    if (kind === 'injury' && bodyPart.length > 120) return refusal('Shorten the body part to 120 characters or fewer.');
    if (kind === 'lab' && (marker || val || unit || ref || flag)) {
      if (!marker || !val) return refusal('Enter both a marker and a value, or clear the lab result.');
      if (marker.length > 120) return refusal('Shorten the marker to 120 characters or fewer.');
      if (val.length > 80) return refusal('Shorten the lab value to 80 characters or fewer.');
      if (unit.length > 40) return refusal('Shorten the unit to 40 characters or fewer.');
      if (ref.length > 80) return refusal('Shorten the reference range to 80 characters or fewer.');
    }
    const numeric = Number(val);
    const labValues =
      kind === 'lab' && marker !== '' && val !== ''
        ? [
            {
              marker,
              value: Number.isFinite(numeric) && String(numeric) === val ? numeric : val,
              unit,
              ...(ref ? { refRange: ref } : {}),
              ...(isFlag(flag) ? { flag } : {}),
            },
          ]
        : undefined;
    return write(api.medical.add, {
      kind,
      date,
      title,
      ...(provider ? { provider } : {}),
      ...(notes ? { notes } : {}),
      ...(kind === 'injury' && bodyPart ? { bodyPart } : {}),
      ...(kind === 'injury' && isSeverity(severity) ? { severity } : {}),
      ...(kind === 'injury' && isStatus(status) ? { injuryStatus: status } : {}),
      ...(labValues ? { labValues } : {}),
    });
  },

  medicalUpdateStatus: async ([id, status]) => {
    if (!isRecordId(id) || !isStatus(status)) return refusal('Invalid injury status.');
    return write(api.medical.update, { recordId: id, injuryStatus: status });
  },

  medicalDelete: async ([id]) =>
    isRecordId(id) ? write(api.medical.remove, { recordId: id }) : refusal('Record not found.'),
};
