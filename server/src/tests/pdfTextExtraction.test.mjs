import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { extractPdfText } from '../services/pdfTextExtraction.service.js';
import {
  DocumentExtractionError,
  MAX_EXTRACTED_TEXT_BYTES,
} from '../services/documentExtraction.utils.js';

const PASSWORD_PADDING = Buffer.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
  0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function padPassword(password) {
  return Buffer.concat([Buffer.from(password, 'latin1'), PASSWORD_PADDING]).subarray(0, 32);
}

function rc4(key, data) {
  const state = Array.from({ length: 256 }, (_value, index) => index);
  let j = 0;

  for (let i = 0; i < state.length; i += 1) {
    j = (j + state[i] + key[i % key.length]) & 0xff;
    [state[i], state[j]] = [state[j], state[i]];
  }

  let i = 0;
  j = 0;
  const output = Buffer.alloc(data.length);
  for (let index = 0; index < data.length; index += 1) {
    i = (i + 1) & 0xff;
    j = (j + state[i]) & 0xff;
    [state[i], state[j]] = [state[j], state[i]];
    output[index] = data[index] ^ state[(state[i] + state[j]) & 0xff];
  }
  return output;
}

function createPdf(objects, trailerEntries = '') {
  const chunks = [Buffer.from('%PDF-1.7\n', 'ascii')];
  const offsets = [0];
  let fileLength = chunks[0].length;

  for (let objectNumber = 1; objectNumber < objects.length; objectNumber += 1) {
    offsets.push(fileLength);
    const object = Buffer.from(
      `${objectNumber} 0 obj\n${objects[objectNumber]}\nendobj\n`,
      'ascii'
    );
    chunks.push(object);
    fileLength += object.length;
  }

  const xrefOffset = fileLength;
  const xrefEntries = offsets
    .map((offset, index) =>
      index === 0 ? '0000000000 65535 f \n' : `${String(offset).padStart(10, '0')} 00000 n \n`
    )
    .join('');
  const trailer = Buffer.from(
    `xref\n0 ${objects.length}\n${xrefEntries}` +
      `trailer\n<< /Size ${objects.length} /Root 1 0 R${trailerEntries} >>\n` +
      `startxref\n${xrefOffset}\n%%EOF\n`,
    'ascii'
  );
  chunks.push(trailer);
  return Buffer.concat(chunks);
}

function escapePdfText(text) {
  return text.replace(/[\\()]/g, '\\$&');
}

function makePdf(pageTexts) {
  const objects = new Array(3 + pageTexts.length * 2 + 1);
  const fontObjectNumber = objects.length - 1;
  const pageObjectNumbers = pageTexts.map((_text, index) => 3 + index * 2);

  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] =
    `<< /Type /Pages /Kids [${pageObjectNumbers.map((number) => `${number} 0 R`).join(' ')}] ` +
    `/Count ${pageTexts.length} >>`;

  pageTexts.forEach((text, index) => {
    const pageObjectNumber = pageObjectNumbers[index];
    const contentObjectNumber = pageObjectNumber + 1;
    const textOperators = [];
    for (const [lineIndex, line] of text.split('\n').entries()) {
      const segments = line.match(/[\s\S]{1,80}/g) ?? [''];
      segments.forEach((segment) => {
        const movement = `1 0 0 1 72 ${720 - lineIndex * 14} Tm `;
        textOperators.push(`${movement}(${escapePdfText(segment)}) Tj`);
      });
    }
    const stream = Buffer.from(
      `BT /F1 12 Tf ${textOperators.join(' ')} ET`,
      'ascii'
    );
    objects[pageObjectNumber] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 ${fontObjectNumber} 0 R >> >> ` +
      `/Contents ${contentObjectNumber} 0 R >>`;
    objects[contentObjectNumber] =
      `<< /Length ${stream.length} >>\nstream\n${stream.toString('ascii')}\nendstream`;
  });

  objects[fontObjectNumber] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  return createPdf(objects);
}

function makeImageOnlyPdf() {
  const objects = new Array(6);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objects[3] =
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' +
    '/Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>';
  const content = 'q 100 0 0 100 100 100 cm /Im0 Do Q';
  objects[4] =
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  objects[5] =
    '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 ' +
    '/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length 7 >>\n' +
    'stream\nFF0000>\nendstream';
  return createPdf(objects);
}

function makeEncryptedPdf() {
  const fileId = Buffer.from('0123456789abcdef', 'ascii');
  const permissions = Buffer.alloc(4);
  permissions.writeInt32LE(-4);
  const ownerKey = crypto.createHash('md5').update(padPassword('owner')).digest().subarray(0, 5);
  const ownerEntry = rc4(ownerKey, padPassword('user'));
  const fileKey = crypto
    .createHash('md5')
    .update(Buffer.concat([padPassword('user'), ownerEntry, permissions, fileId]))
    .digest()
    .subarray(0, 5);
  const objectKey = crypto
    .createHash('md5')
    .update(Buffer.concat([fileKey, Buffer.from([4, 0, 0, 0, 0])]))
    .digest()
    .subarray(0, 10);
  const encryptedStream = rc4(
    objectKey,
    Buffer.from('BT /F1 12 Tf 72 720 Td (secret) Tj ET', 'ascii')
  );
  const objects = new Array(7);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objects[3] =
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' +
    '/Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>';
  objects[4] =
    `<< /Length ${encryptedStream.length} >>\nstream\n` +
    `${encryptedStream.toString('latin1')}\nendstream`;
  objects[5] =
    `<< /Filter /Standard /V 1 /R 2 /Length 40 /O <${ownerEntry.toString('hex')}> ` +
    `/U <${rc4(fileKey, PASSWORD_PADDING).toString('hex')}> /P -4 >>`;
  objects[6] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';

  return createPdf(
    objects,
    ` /Encrypt 5 0 R /ID [<${fileId.toString('hex')}> <${fileId.toString('hex')}>]`
  );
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

describe('extractPdfText', () => {
  it('extracts one page of text and returns the actual page count', async () => {
    const result = await extractPdfText(makePdf(['A useful PDF paragraph.']));

    assert.deepEqual(result, {
      text: 'A useful PDF paragraph.',
      pageCount: 1,
    });
  });

  it('extracts multiple pages and retains their boundaries', async () => {
    const result = await extractPdfText(makePdf(['First page', 'Second page']));

    assert.equal(result.pageCount, 2);
    assert.ok(result.text.includes('First page'));
    assert.ok(result.text.includes('Second page'));
    assert.ok(result.text.includes('\f'));
  });

  it('normalizes excessive whitespace without collapsing paragraph breaks', async () => {
    const result = await extractPdfText(makePdf(['First   line\n\n\nSecond line']));

    assert.equal(result.text, 'First line\nSecond line');
  });

  it('rejects empty and image-only PDFs with no extractable text', async () => {
    await assertExtractionError(extractPdfText(makePdf([''])), 'DOCUMENT_EMPTY');
    await assertExtractionError(extractPdfText(makeImageOnlyPdf()), 'DOCUMENT_EMPTY');
  });

  it('maps malformed PDFs to a controlled corruption error', async () => {
    await assertExtractionError(
      extractPdfText(Buffer.from('%PDF-not a valid PDF')),
      'DOCUMENT_CORRUPT'
    );
  });

  it('maps encrypted PDFs to a controlled encryption error', async () => {
    await assertExtractionError(extractPdfText(makeEncryptedPdf()), 'DOCUMENT_ENCRYPTED');
  });

  it('accepts a document at the 500-page limit', async () => {
    const result = await extractPdfText(makePdf(Array(500).fill('page')));

    assert.equal(result.pageCount, 500);
  });

  it('rejects PDFs with more than 500 pages', async () => {
    await assertExtractionError(
      extractPdfText(makePdf(Array(501).fill('page'))),
      'DOCUMENT_PAGE_LIMIT_EXCEEDED'
    );
  });

  it('enforces the extracted-text limit in UTF-8 bytes', async () => {
    const oversizedText = 'x'.repeat(MAX_EXTRACTED_TEXT_BYTES + 1);
    await assertExtractionError(
      extractPdfText(makePdf([oversizedText])),
      'EXTRACTED_TEXT_LIMIT_EXCEEDED'
    );
  });
});
