import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { extractDocxText } from '../services/docxTextExtraction.service.js';
import {
  DocumentExtractionError,
  MAX_EXTRACTED_TEXT_BYTES,
} from '../services/documentExtraction.utils.js';

const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XML_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function escapeXml(text) {
  return text.replace(/[<>&'"]/g, (character) => ({
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    "'": '&apos;',
    '"': '&quot;',
  })[character]);
}

function paragraph(text, style = '') {
  const paragraphProperties = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
  return `<w:p>${paragraphProperties}<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function table(rows) {
  return `<w:tbl>${rows.map((row) =>
    `<w:tr>${row.map((cell) => `<w:tc>${paragraph(cell)}</w:tc>`).join('')}</w:tr>`
  ).join('')}</w:tbl>`;
}

function makeDocx(body = '') {
  const files = {
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ' +
      'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>',
    '_rels/.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" ' +
      'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" ' +
      'Target="word/document.xml"/></Relationships>',
    'word/document.xml':
      `<w:document xmlns:w="${XML_NS}"><w:body>${body}<w:sectPr/></w:body></w:document>`,
  };
  const archive = zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, content]) => [name, strToU8(content)])
    )
  );
  return Buffer.from(archive);
}

async function assertExtractionError(promise, expectedCode) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof DocumentExtractionError);
    assert.equal(error.code, expectedCode);
    assert.equal(error.retryable, false);
    assert.equal(error.cause, undefined);
    return true;
  });
}

describe('extractDocxText', () => {
  it('extracts paragraphs and headings with meaningful paragraph separation', async () => {
    const buffer = makeDocx(
      paragraph('Chapter One', 'Heading1') +
      paragraph('First paragraph.') +
      paragraph('Second paragraph.')
    );
    const result = await extractDocxText(buffer);

    assert.equal(result.pageCount, null);
    assert.ok(result.text.includes('Chapter One'));
    assert.ok(result.text.includes('First paragraph.\n\nSecond paragraph.'));
    assert.equal(result.text.includes('<h1>'), false);
  });

  it('extracts readable text from table cells', async () => {
    const result = await extractDocxText(
      makeDocx(table([['Name', 'Value'], ['Example', '42']]))
    );

    assert.ok(result.text.includes('Name'));
    assert.ok(result.text.includes('Value'));
    assert.ok(result.text.includes('Example'));
    assert.ok(result.text.includes('42'));
  });

  it('rejects an empty document with no extractable text', async () => {
    await assertExtractionError(extractDocxText(makeDocx()), 'DOCUMENT_EMPTY');
  });

  it('maps malformed OOXML to a controlled extraction error', async () => {
    await assertExtractionError(
      extractDocxText(makeDocx('<w:p><w:r><w:t>unterminated')),
      'DOCUMENT_EXTRACTION_FAILED'
    );
  });

  it('rejects invalid ZIP archives as corrupt documents', async () => {
    await assertExtractionError(
      extractDocxText(Buffer.from('not a DOCX archive')),
      'DOCUMENT_CORRUPT'
    );
  });

  it('rejects valid ZIP archives missing the DOCX main document', async () => {
    const archive = zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      'word/styles.xml': strToU8('<w:styles/>'),
    });

    await assertExtractionError(
      extractDocxText(Buffer.from(archive)),
      'DOCUMENT_CORRUPT'
    );
  });

  it('enforces the extracted-text limit in UTF-8 bytes', async () => {
    const oversizedUnicodeText = '漢'.repeat(Math.floor(MAX_EXTRACTED_TEXT_BYTES / 3) + 1);
    assert.ok(Buffer.byteLength(oversizedUnicodeText, 'utf8') > MAX_EXTRACTED_TEXT_BYTES);

    await assertExtractionError(
      extractDocxText(makeDocx(paragraph(oversizedUnicodeText))),
      'EXTRACTED_TEXT_LIMIT_EXCEEDED'
    );
  });
});
