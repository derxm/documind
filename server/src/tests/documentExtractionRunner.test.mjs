import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { runDocumentExtraction } from '../services/documentExtractionRunner.js';
import { DocumentExtractionError } from '../services/documentExtraction.utils.js';

const DOCX_CONTENT_TYPES =
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ' +
  'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '</Types>';
const DOCX_RELATIONSHIPS =
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" ' +
  'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" ' +
  'Target="word/document.xml"/></Relationships>';

function makeDocx() {
  const files = {
    '[Content_Types].xml': DOCX_CONTENT_TYPES,
    '_rels/.rels': DOCX_RELATIONSHIPS,
    'word/document.xml':
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:body><w:p><w:r><w:t>Thread extraction succeeds</w:t></w:r></w:p>' +
      '<w:sectPr/></w:body></w:document>',
  };
  return Buffer.from(
    zipSync(Object.fromEntries(
      Object.entries(files).map(([name, text]) => [name, strToU8(text)])
    ))
  );
}

function makePdf() {
  const stream = 'BT /F1 12 Tf 72 720 Td (Thread PDF extraction succeeds) Tj ET';
  const objects = [
    null,
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' +
      '/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const chunks = [Buffer.from('%PDF-1.4\n')];
  const offsets = [0];
  let length = chunks[0].length;

  for (let objectNumber = 1; objectNumber < objects.length; objectNumber += 1) {
    offsets.push(length);
    const chunk = Buffer.from(`${objectNumber} 0 obj\n${objects[objectNumber]}\nendobj\n`);
    chunks.push(chunk);
    length += chunk.length;
  }

  const xrefOffset = length;
  const xref = offsets
    .map((offset, index) =>
      index === 0 ? '0000000000 65535 f \n' : `${String(offset).padStart(10, '0')} 00000 n \n`
    )
    .join('');
  chunks.push(Buffer.from(
    `xref\n0 ${objects.length}\n${xref}` +
      `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\n` +
      `startxref\n${xrefOffset}\n%%EOF\n`
  ));
  return Buffer.concat(chunks);
}

describe('document extraction runner', () => {
  it('runs the existing PDF extractor in a terminable worker thread', async () => {
    const result = await runDocumentExtraction('pdf', makePdf(), 10_000);

    assert.equal(result.pageCount, 1);
    assert.equal(result.text, 'Thread PDF extraction succeeds');
  });

  it('runs the existing DOCX extractor in a terminable worker thread', async () => {
    const result = await runDocumentExtraction('docx', makeDocx(), 10_000);

    assert.equal(result.pageCount, null);
    assert.equal(result.text, 'Thread extraction succeeds');
  });

  it('returns controlled extraction errors without parser details', async () => {
    await assert.rejects(
      () => runDocumentExtraction('docx', Buffer.from('invalid archive'), 10_000),
      (error) => {
        assert.ok(error instanceof DocumentExtractionError);
        assert.equal(error.code, 'DOCUMENT_CORRUPT');
        assert.equal(error.cause, undefined);
        assert.equal(error.message.includes('invalid archive'), false);
        return true;
      }
    );
  });

  it('terminates extraction threads when their deadline expires', async () => {
    await assert.rejects(
      () => runDocumentExtraction('docx', makeDocx(), 1),
      (error) => error.code === 'DOCUMENT_PROCESSING_TIMEOUT'
    );
  });
});
