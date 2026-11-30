/** Google Calendar's event colours (ids "1".."11"); areas use these so Lift and GCal match. */
export const GCAL_COLORS: Record<string, { name: string; hex: string }> = {
  '1': { name: 'Lavender', hex: '#7986cb' },
  '2': { name: 'Sage', hex: '#33b679' },
  '3': { name: 'Grape', hex: '#8e24aa' },
  '4': { name: 'Flamingo', hex: '#e67c73' },
  '5': { name: 'Banana', hex: '#f6bf26' },
  '6': { name: 'Tangerine', hex: '#f4511e' },
  '7': { name: 'Peacock', hex: '#039be5' },
  '8': { name: 'Graphite', hex: '#616161' },
  '9': { name: 'Blueberry', hex: '#3f51b5' },
  '10': { name: 'Basil', hex: '#0b8043' },
  '11': { name: 'Tomato', hex: '#d50000' },
};
/** Brighter versions for text and bars on Lift's black background. */
export const APP_COLORS: Record<string, string> = {
  '1': '#9aa5e0',
  '2': '#4fc98f',
  '3': '#b65fd0',
  '4': '#f0958d',
  '5': '#f6c945',
  '6': '#ff7a4a',
  '7': '#35b4f0',
  '8': '#9a9a9a',
  '9': '#7c8cf0',
  '10': '#3fae6e',
  '11': '#ff5a5a',
};
export const COLOR_IDS = Object.keys(GCAL_COLORS);
