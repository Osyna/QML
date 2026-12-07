import { QmlDocument } from '../document';
import { CheckMethod } from '../model';
import { fromCsv, toCsv } from './csv';
import { fromGift, toGift } from './gift';
import { fromQti, toQtiPackage } from './qti';
import { zip } from './zip';
import { unzip } from '../../common/zip-read';
import { deflateRawSync } from 'node:zlib';

const doc: QmlDocument = {
  qml: '1.0',
  questionnaire: { name: 'Quiz', type: 'Questionnaire' },
  questions: [
    {
      key: 'one',
      type: 'MCQ',
      points: 2,
      content: {
        text: 'Which, "one"?\nChoose',
        answers: [
          { answerText: 'A', isCorrect: true },
          { answerText: 'B', isCorrect: false },
        ],
      },
    },
  ],
};

describe('interchange formats', () => {
  it('round trips CSV quotes and correctness', () => {
    const result = fromCsv(toCsv(doc)).questions[0];
    expect(result).toMatchObject({
      type: 'MCQ',
      points: 2,
      content: { text: doc.questions[0].content.text, answers: doc.questions[0].content.answers },
    });
  });
  it('reports CSV row errors', () => {
    expect(() => fromCsv(toCsv(doc).replace(',2,', ',oops,'))).toThrow(
      expect.objectContaining({ code: 'INVALID_DEFINITION' }),
    );
  });
  it('parses GIFT titles, comments, escaped characters and feedback', () => {
    const q = fromGift('// note\n::Title::What \\{x\\}? {=A\\~B#good ~wrong}').questions[0];
    expect(q).toMatchObject({
      key: 'Title',
      type: 'MCQ',
      content: {
        text: 'What {x}?',
        answers: [
          { answerText: 'A~B', isCorrect: true },
          { answerText: 'wrong', isCorrect: false },
        ],
        feedback: { correct: 'good' },
      },
    });
  });
  it('round trips GIFT choices', () => {
    expect(fromGift(toGift(doc).text).questions[0]).toMatchObject({
      type: 'MCQ',
      points: 2,
      content: { text: doc.questions[0].content.text, answers: doc.questions[0].content.answers },
    });
  });
  it('round trips QTI choices', () => {
    expect(fromQti(toQtiPackage(doc).files).questions[0]).toMatchObject({
      type: 'MCQ',
      points: 2,
      content: {
        text: doc.questions[0].content.text,
        answers: [
          { answerText: 'A', isCorrect: true },
          { answerText: 'B', isCorrect: false },
        ],
      },
    });
  });
  it('round trips hotspots and scale bounds', () => {
    const source: QmlDocument = {
      ...doc,
      questions: [
        {
          key: 'map',
          type: 'Hotspot',
          content: {
            text: 'Map',
            multimedia: 'https://example.test/map.png',
            regions: [
              { id: 'a', shape: 'rect', coords: [10, 20, 30, 40], isCorrect: true },
              { id: 'b', shape: 'polygon', coords: [0, 0, 5, 0, 5, 5] },
            ],
          },
        },
        {
          key: 'scale',
          type: 'Slider',
          content: {
            text: 'Score',
            range: { min: 1, max: 10, step: 1 },
            answers: [{ answerText: '5' }],
          },
        },
      ],
    };
    const result = fromQti(toQtiPackage(source).files).questions;
    expect(result[0].content.regions).toEqual([
      { id: 'H1', shape: 'rect', coords: [10, 20, 30, 40], isCorrect: true },
      { id: 'H2', shape: 'polygon', coords: [0, 0, 5, 0, 5, 5], isCorrect: false },
    ]);
    expect(result[1]).toMatchObject({
      type: 'Slider',
      content: { range: { min: 1, max: 10, step: 1 }, answers: [{ answerText: '5' }] },
    });
  });
  it('retains QML scale and AI grading kinds through QTI', () => {
    const source: QmlDocument = {
      ...doc,
      questions: [
        { key: 'rating', type: 'Rating', content: { text: 'Rate', range: { min: 1, max: 5 } } },
        { key: 'nps', type: 'NPS', content: { text: 'Recommend?', range: { min: 0, max: 10 } } },
        {
          key: 'ai',
          type: 'Free-Text',
          check: { method: CheckMethod.AI },
          content: { text: 'Explain' },
        },
      ],
    };
    const questions = fromQti(toQtiPackage(source).files).questions;
    expect(questions.map((q) => q.type)).toEqual(['Rating', 'NPS', 'Free-Text']);
    expect(questions[2].check?.method).toBe(CheckMethod.AI);
  });
  it('writes and reads deterministic UTF-8 ZIP entries', () => {
    const data = zip({ 'é.txt': 'hello', binary: new Uint8Array([0, 255]) });
    expect(zip({ 'é.txt': 'hello', binary: new Uint8Array([0, 255]) })).toEqual(data);
    expect(unzip(data)['é.txt']).toEqual(new TextEncoder().encode('hello'));
  });
  it('reads deflated entries', () => {
    const data = zip({ a: 'hello' });
    const compressed = deflateRawSync(Buffer.from('hello'));
    const view = new DataView(data.buffer);
    const central = 36;
    const result = new Uint8Array(data.length + compressed.length - 5);
    result.set(data.subarray(0, 31));
    result.set(compressed, 31);
    result.set(data.subarray(central), 31 + compressed.length);
    const v = new DataView(result.buffer);
    const c = 31 + compressed.length;
    v.setUint16(8, 8, true);
    v.setUint32(18, compressed.length, true);
    v.setUint16(c + 10, 8, true);
    v.setUint32(c + 20, compressed.length, true);
    v.setUint32(result.length - 6, c, true);
    expect(new TextDecoder().decode(unzip(result).a)).toBe('hello');
    expect(view.getUint32(0, true)).toBe(0x04034b50);
  });
});
