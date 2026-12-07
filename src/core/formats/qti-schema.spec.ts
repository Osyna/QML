import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import { fromQti, toQtiPackage } from './qti';
import { QmlDocument } from '../document';

const cache = join(process.cwd(), 'test/.cache/qti');
const roots = [
  [
    'https://www.imsglobal.org/xsd/imsqti_v2p1.xsd',
    '3fcdd1673908d553434529828032031e6bc6a0cf5ae310ccc40645b4382d1c89',
  ],
  [
    'https://www.imsglobal.org/xsd/imscp_v1p1.xsd',
    '464ea5ada964c8310146f8a7ae77cb9f336cfda5285ba8f7d5882c1779ddb2d4',
  ],
] as const;
const fileName = (url: string) => `${createHash('sha256').update(url).digest('hex')}.xsd`;

async function schemas() {
  await mkdir(cache, { recursive: true });
  const pending: string[] = roots.map(([url]) => url);
  const seen = new Set<string>();
  while (pending.length) {
    const url = pending.shift()!;
    if (seen.has(url)) continue;
    seen.add(url);
    let bytes: Buffer;
    const rawPath = join(cache, `${fileName(url)}.download`);
    try {
      bytes = await readFile(rawPath);
    } catch {
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        bytes = Buffer.from(await response.arrayBuffer());
      } catch (error) {
        throw new Error(`Unable to download QTI schema ${url}: ${String(error)}`);
      }
      await writeFile(rawPath, bytes);
    }
    const expected = roots.find(([root]) => root === url)?.[1];
    if (expected && createHash('sha256').update(bytes).digest('hex') !== expected)
      throw new Error(`QTI schema checksum mismatch: ${url}`);
    let source =
      bytes[0] === 0xff && bytes[1] === 0xfe
        ? new TextDecoder('utf-16le')
            .decode(bytes)
            .replace(/encoding=["']utf-16["']/i, 'encoding=\"UTF-8\"')
        : bytes.toString('utf8');
    const tags = source.match(/<(?:\w+:)?(?:import|include|redefine)\b[^>]*>/g) ?? [];
    for (const tag of tags) {
      const location = tag.match(/schemaLocation\s*=\s*["']([^"']+)["']/)?.[1];
      if (!location) continue;
      const child = new URL(location, url);
      if (child.protocol === 'http:') child.protocol = 'https:';
      const target = child.toString();
      pending.push(target);
      source = source.replace(tag, tag.replace(location, fileName(target)));
    }
    await writeFile(join(cache, fileName(url)), source);
  }
}

describe('QTI schemas', () => {
  jest.setTimeout(180000);
  it('validates every exported item, test and manifest', async () => {
    await schemas();
    const doc: QmlDocument = {
      qml: '1.0',
      questionnaire: { name: 'Schema test', type: 'Questionnaire' },
      questions: [
        {
          key: 'choice',
          type: 'MCQ',
          content: {
            text: 'Choice',
            feedback: { correct: 'Well done', incorrect: 'Try again' },
            answers: [{ answerText: 'A', isCorrect: true }, { answerText: 'B' }],
          },
        },
        {
          key: 'dropdown',
          type: 'Dropdown',
          content: {
            text: 'Choose',
            answers: [{ answerText: 'A', isCorrect: true }, { answerText: 'B' }],
          },
        },
        {
          key: 'numeric',
          type: 'Numeric',
          content: { text: 'Number', answers: [{ answerText: '5' }] },
        },
        {
          key: 'hotspot',
          type: 'Hotspot',
          content: {
            text: 'Map',
            multimedia: 'https://example.test/map.png',
            regions: [{ id: 'a', shape: 'circle', coords: [10, 10, 5], isCorrect: true }],
          },
        },
        {
          key: 'slider',
          type: 'Slider',
          content: { text: 'Rate', range: { min: 0, max: 10, step: 1 } },
        },
        {
          key: 'matrix',
          type: 'Matrix',
          content: {
            text: 'Match',
            pairs: [
              { left: 'A', right: 'B' },
              { left: 'C', right: 'D' },
            ],
          },
        },
        {
          key: 'blanks',
          type: 'Fill-in-the-Blank',
          content: { text: 'Fill both', blanks: [['a', 'A'], ['b']] },
        },
      ],
    };
    const { files, skipped } = toQtiPackage(doc);
    expect(skipped).toEqual([]);
    for (const [name, xml] of Object.entries(files)) {
      const path = join(cache, name);
      await writeFile(path, xml);
      const schema = name === 'imsmanifest.xml' ? roots[1][0] : roots[0][0];
      try {
        execFileSync(
          'xmllint',
          ['--nonet', '--noout', '--schema', join(cache, fileName(schema)), path],
          { stdio: 'pipe' },
        );
      } catch (error) {
        throw new Error(`${name}: ${String((error as { stderr?: Buffer }).stderr ?? error)}`);
      }
    }
    expect(await readFile(join(cache, 'test.xml'), 'utf8')).toContain('assessmentTest');
  });
  it('imports pinned IMS example items', async () => {
    const samples = [
      ['choice_multiple.xml', '5548b4c85e8413f18eb63671f83a06e6df773fc25364e585ff73fdfc6a2ca583'],
      ['hotspot.xml', 'ae59f6b73c01a748b4bf88fa959e63ad5945288dc2f60b8958fbcfc0f9bf6fa2'],
      ['text_entry.xml', '103a273b8aae78f6a531f747788206cbe1a17e5b10d40362a0b8b6e07c2fe2e8'],
    ];
    const questions = [];
    for (const [name, hash] of samples) {
      const url = `https://raw.githubusercontent.com/oat-sa/qti-sdk/master/test/samples/ims/items/2_1_1/${name}`;
      const response = await fetch(url);
      if (!response.ok)
        throw new Error(`Unable to download QTI sample ${url}: HTTP ${response.status}`);
      const xml = await response.text();
      expect(createHash('sha256').update(xml).digest('hex')).toBe(hash);
      questions.push(fromQti({ [name]: xml }).questions[0]);
    }
    expect(questions[0]).toMatchObject({
      type: 'MCQ',
      content: {
        multiple: true,
        answers: expect.arrayContaining([
          expect.objectContaining({ id: 'H', answerText: 'Hydrogen', isCorrect: true }),
          expect.objectContaining({ id: 'O', answerText: 'Oxygen', isCorrect: true }),
        ]),
      },
    });
    expect(questions[1]).toMatchObject({
      type: 'Hotspot',
      content: {
        regions: expect.arrayContaining([
          expect.objectContaining({
            id: 'A',
            shape: 'circle',
            coords: [77, 115, 8],
            isCorrect: true,
          }),
        ]),
      },
    });
    expect(questions[2]).toMatchObject({
      type: 'Free-Text',
      content: { answers: [{ answerText: 'York' }] },
    });
  });
});
