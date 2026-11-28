// Every generated document renders to a PDF without errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as oc from '../oc-core/src/index.js';
import { htmlToPdf, parseHtml } from '../website/functions/api/_lib/pdf.js';

test('all statutory documents render to PDF', async () => {
  const today = '2026-11-28';
  const demo = oc.buildDemoOc(today);
  const lot3 = demo.lots[2];
  const owing = demo.levies.filter((l) => l.lotId === lot3.id && oc.outstandingCents(l) > 0 && l.issueDate <= today).map((l) => l.id);
  const agm = demo.meetings[0];
  const docs = [
    oc.docs.feeNotice(demo, lot3.id, owing), oc.docs.finalNotice(demo, lot3.id, owing),
    oc.docs.meetingNotice(demo, agm.id), oc.docs.minutesDoc(demo, agm.id), oc.docs.registerDoc(demo),
    oc.docs.certificateDoc(demo, demo.certificates[0].id, { today }), oc.docs.financialStatementDoc(demo, today),
  ];
  for (const html of docs) {
    const bytes = await htmlToPdf(html);
    assert.equal(Buffer.from(bytes.subarray(0, 5)).toString(), '%PDF-');
    assert.ok(bytes.length > 2000);
  }
});

test('unsupported characters and long words do not break rendering', async () => {
  const rows = Array.from({ length: 120 }, (_, i) => `<tr><td>Row ${i} &amp; “quotes”</td><td class="n">$${i}.00</td></tr>`).join('');
  const html = `<html><body><h1>Test ≥ → 漢字</h1><p>${'x'.repeat(400)}</p><table><tr><th>A</th><th class="n">B</th></tr>${rows}</table></body></html>`;
  const bytes = await htmlToPdf(html);
  assert.equal(Buffer.from(bytes.subarray(0, 5)).toString(), '%PDF-');
  assert.equal(parseHtml('<p>a &amp; b</p>').children[0].children[0].text, 'a & b');
});
