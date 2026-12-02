// Writes the "Send to Lift" iOS Shortcut (docs/finance-track.md, F3): a personal automation on "Message received"
// runs it with the message as its input, and it POSTs the text and sender to Lift's alert endpoint with the
// person's key, which the Shortcut asks for when it is added (an import question, so no key is ever in this file).
//
//   node tools/shortcut.mjs [--endpoint <url>] [--check]
//
// It writes public/shortcuts/lift-bank-alerts.unsigned.shortcut (an XML property list). iOS 15+ imports only a
// signed Shortcut, so after any change sign it on a Mac and record the signed file:
//   shortcuts sign --mode anyone --input lift-bank-alerts.unsigned.shortcut --output signed.shortcut
//   node tools/shortcut.mjs --signed signed.shortcut
// which writes public/shortcuts/Send to Lift.shortcut (iOS names the Shortcut after the file) and the hash of the
// unsigned file it was signed from; --check fails when the two have drifted apart.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = args.indexOf('--endpoint');
const endpoint = at >= 0 ? args[at + 1] : 'https://ardent-butterfly-982.convex.site/money/alerts';
const out = join(root, 'public/shortcuts/lift-bank-alerts.unsigned.shortcut');

const KEY_UUID = '6D0C2A51-4E0B-4C8B-9B1E-2F1A8C2B7A01';
const URL_UUID = '9A2E7C44-1B3D-4F5E-8A6B-3C4D5E6F7A02';
const POST_UUID = 'C3B1D2E4-5F60-4718-9A2B-4C5D6E7F8A03';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function plist(value, indent = '') {
  const next = `${indent}  `;
  if (typeof value === 'string') return `${indent}<string>${esc(value)}</string>`;
  if (typeof value === 'number') return `${indent}<integer>${value}</integer>`;
  if (typeof value === 'boolean') return `${indent}<${value}/>`;
  if (Array.isArray(value))
    return `${indent}<array>\n${value.map((v) => plist(v, next)).join('\n')}\n${indent}</array>`;
  const rows = Object.entries(value).map(([k, v]) => `${next}<key>${esc(k)}</key>\n${plist(v, next)}`);
  return `${indent}<dict>\n${rows.join('\n')}\n${indent}</dict>`;
}

const OBJ = '￼';
const tokenString = (text, attachments) => ({
  Value: { string: text, attachmentsByRange: attachments },
  WFSerializationType: 'WFTextTokenString',
});
const output = (uuid, name) => ({ Type: 'ActionOutput', OutputUUID: uuid, OutputName: name });
const input = (property) => ({
  Type: 'ExtensionInput',
  ...(property ? { Aggrandizements: [{ Type: 'WFPropertyVariableAggrandizement', PropertyName: property }] } : {}),
});
const textField = (value) => ({ WFItemType: 0, WFKey: tokenString(value.key, {}), WFValue: value.value });

const actions = [
  {
    WFWorkflowActionIdentifier: 'is.workflow.actions.gettext',
    WFWorkflowActionParameters: { UUID: KEY_UUID, WFTextActionText: 'lsms_paste-your-key-here' },
  },
  {
    WFWorkflowActionIdentifier: 'is.workflow.actions.gettext',
    WFWorkflowActionParameters: { UUID: URL_UUID, WFTextActionText: endpoint },
  },
  {
    WFWorkflowActionIdentifier: 'is.workflow.actions.downloadurl',
    WFWorkflowActionParameters: {
      UUID: POST_UUID,
      WFURL: tokenString(OBJ, { '{0, 1}': output(URL_UUID, 'Text') }),
      WFHTTPMethod: 'POST',
      ShowHeaders: true,
      WFHTTPHeaders: {
        Value: {
          WFDictionaryFieldValueItems: [
            textField({
              key: 'Authorization',
              value: tokenString(`Bearer ${OBJ}`, { '{7, 1}': output(KEY_UUID, 'Text') }),
            }),
          ],
        },
        WFSerializationType: 'WFDictionaryFieldValue',
      },
      WFHTTPBodyType: 'JSON',
      WFJSONValues: {
        Value: {
          WFDictionaryFieldValueItems: [
            textField({ key: 'sender', value: tokenString(OBJ, { '{0, 1}': input('Sender') }) }),
            textField({ key: 'body', value: tokenString(OBJ, { '{0, 1}': input(null) }) }),
          ],
        },
        WFSerializationType: 'WFDictionaryFieldValue',
      },
    },
  },
];

const shortcut = {
  WFWorkflowName: 'Send to Lift',
  WFWorkflowMinimumClientVersion: 900,
  WFWorkflowMinimumClientVersionString: '900',
  WFWorkflowClientVersion: '2302.0.4',
  WFWorkflowIcon: { WFWorkflowIconStartColor: 4292093695, WFWorkflowIconGlyphNumber: 59511 },
  WFWorkflowTypes: [],
  WFWorkflowInputContentItemClasses: ['WFStringContentItem', 'WFGenericFileContentItem'],
  WFWorkflowHasShortcutInputVariables: true,
  WFWorkflowImportQuestions: [
    {
      ActionIndex: 0,
      Category: 'Parameter',
      ParameterKey: 'WFTextActionText',
      Text: 'Paste the key from Lift → Money → Bank alerts. It lets this Shortcut send bank SMS to your Lift, and nothing else.',
      DefaultValue: '',
    },
    {
      ActionIndex: 1,
      Category: 'Parameter',
      ParameterKey: 'WFTextActionText',
      Text: 'Lift’s alert address (keep the one shown unless Lift → Money → Bank alerts shows another).',
      DefaultValue: endpoint,
    },
  ],
  WFWorkflowActions: actions,
};

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
${plist(shortcut)}
</plist>
`;

const signed = join(root, 'public/shortcuts/Send to Lift.shortcut');
const signedFrom = join(root, 'public/shortcuts/signed-from.sha256');
const hash = createHash('sha256').update(xml).digest('hex');
const isSigned = (file) => readFileSync(file).subarray(0, 4).toString('latin1') === 'AEA1';
const signedAt = args.indexOf('--signed');

if (args.includes('--check')) {
  const stale = (why) => {
    console.error(why);
    process.exit(1);
  };
  if (readFileSync(out, 'utf8') !== xml) stale(`${out} is stale: run node tools/shortcut.mjs, then sign it again`);
  let from = '';
  try {
    from = readFileSync(signedFrom, 'utf8').trim();
  } catch {
    stale(`${signedFrom} is missing: sign the Shortcut and run node tools/shortcut.mjs --signed <file>`);
  }
  if (from !== hash || !isSigned(signed))
    stale(`${signed} was not signed from the current Shortcut: sign it again (see tools/shortcut.mjs)`);
} else if (signedAt >= 0) {
  const file = args[signedAt + 1];
  if (readFileSync(out, 'utf8') !== xml) throw new Error(`${out} is stale: run node tools/shortcut.mjs and sign that`);
  if (!file || !isSigned(file)) throw new Error('Give the file shortcuts sign wrote (an Apple Encrypted Archive).');
  writeFileSync(signed, readFileSync(file));
  writeFileSync(signedFrom, `${hash}\n`);
  console.log(`wrote ${signed}`);
} else {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, xml);
  console.log(`wrote ${out}`);
}
