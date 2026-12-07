import { XMLParser } from 'fast-xml-parser';
import { QmlDocument, QML_VERSION } from '../document';
import { CheckMethod, PathNodeType } from '../model';
import { SkippedQuestion } from './gift';

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
const list = <T>(x: T | T[] | undefined): T[] =>
  x === undefined ? [] : Array.isArray(x) ? x : [x];
type Xml = Record<string, any>;
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false,
});
function descendants(value: unknown, name: string): Xml[] {
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap((entry) => descendants(entry, name));
  const node = value as Xml;
  return [
    ...list<Xml>(node[name]),
    ...Object.entries(node).flatMap(([key, child]) =>
      key === name || key.startsWith('@') ? [] : descendants(child, name),
    ),
  ];
}

export function toQtiPackage(doc: QmlDocument): {
  files: Record<string, string>;
  skipped: SkippedQuestion[];
} {
  const files: Record<string, string> = {};
  const skipped: SkippedQuestion[] = [];
  const refs: string[] = [];
  const resources: string[] = [];
  const refByKey = new Map<string, string>();
  for (const [index, q] of doc.questions.entries()) {
    const prefix =
      q.type === 'Yes-No'
        ? 'yesno'
        : q.type === 'Rating'
          ? 'qml_rating'
          : q.type === 'NPS'
            ? 'qml_nps'
            : q.type === 'Free-Text' && q.check?.method === CheckMethod.AI
              ? 'qml_ai'
              : 'item';
    const id = `${prefix}${index + 1}`;
    const answers = q.content.answers ?? [];
    let interaction = '';
    let base = 'identifier';
    let cardinality = 'single';
    let values: string[] = [];
    let processing = '';
    let declarations = '';
    if (q.type === 'MCQ' || q.type === 'Yes-No' || q.type === 'Dropdown' || q.type === 'Ranking') {
      const opts =
        q.type === 'Yes-No' && answers.length < 2
          ? [
              {
                answerText: 'Yes',
                isCorrect: answers.some((a) => /^(yes|true)$/i.test(a.answerText) && a.isCorrect),
              },
              {
                answerText: 'No',
                isCorrect: answers.some((a) => /^(no|false)$/i.test(a.answerText) && a.isCorrect),
              },
            ]
          : answers;
      cardinality = q.type === 'Ranking' ? 'ordered' : q.content.multiple ? 'multiple' : 'single';
      values = opts.flatMap((a, i) => (q.type === 'Ranking' || a.isCorrect ? [`C${i + 1}`] : []));
      const tag =
        q.type === 'Ranking'
          ? 'orderInteraction'
          : q.type === 'Dropdown'
            ? 'inlineChoiceInteraction'
            : 'choiceInteraction';
      const option = q.type === 'Dropdown' ? 'inlineChoice' : 'simpleChoice';
      interaction = `<${tag} responseIdentifier="RESPONSE"${tag === 'choiceInteraction' ? ` maxChoices="${q.content.multiple ? 0 : 1}"` : ''}>${opts.map((a, i) => `<${option} identifier="C${i + 1}">${esc(a.answerText)}</${option}>`).join('')}</${tag}>`;
    } else if (q.type === 'Free-Text' || q.type === 'Numeric') {
      base = q.type === 'Numeric' ? 'float' : 'string';
      values = answers.map((a) => a.answerText);
      interaction =
        q.check?.method === CheckMethod.Manual || q.check?.method === CheckMethod.AI
          ? '<extendedTextInteraction responseIdentifier="RESPONSE"/>'
          : '<textEntryInteraction responseIdentifier="RESPONSE"/>';
      if (q.type === 'Numeric' && values.length)
        processing = `<responseProcessing><responseCondition><responseIf><equal toleranceMode="absolute" tolerance="${esc(q.check?.tolerance ?? 0)}"><variable identifier="RESPONSE"/><baseValue baseType="float">${esc(values[0])}</baseValue></equal><setOutcomeValue identifier="SCORE"><baseValue baseType="float">${q.points ?? 1}</baseValue></setOutcomeValue></responseIf></responseCondition></responseProcessing>`;
    } else if (q.type === 'Fill-in-the-Blank') {
      const blanks = q.content.blanks ?? [];
      if (!blanks.length || blanks.some((blank) => !blank.length)) {
        skipped.push({ key: q.key, type: q.type, reason: 'Missing blank answers' });
        continue;
      }
      declarations = blanks
        .map(
          (blank, i) =>
            `<responseDeclaration identifier="BLANK${i + 1}" cardinality="single" baseType="string"><correctResponse><value>${esc(blank[0])}</value></correctResponse><mapping defaultValue="0">${blank.map((answer) => `<mapEntry mapKey="${esc(answer)}" mappedValue="1" caseSensitive="${!!q.check?.caseSensitive}"/>`).join('')}</mapping></responseDeclaration>`,
        )
        .join('');
      interaction = `<p>${blanks.map((_, i) => `<textEntryInteraction responseIdentifier="BLANK${i + 1}"/>`).join(' ')}</p>`;
      const checks = blanks
        .map(
          (_, i) =>
            `<gte><mapResponse identifier="BLANK${i + 1}"/><baseValue baseType="float">1</baseValue></gte>`,
        )
        .join('');
      processing = `<responseProcessing><responseCondition><responseIf>${blanks.length > 1 ? `<and>${checks}</and>` : checks}<setOutcomeValue identifier="SCORE"><baseValue baseType="float">${q.points ?? 1}</baseValue></setOutcomeValue></responseIf></responseCondition></responseProcessing>`;
    } else if (q.type === 'Slider' || q.type === 'Rating' || q.type === 'NPS') {
      base = 'float';
      values = answers.map((a) => a.answerText);
      const range = q.content.range ?? { min: 0, max: q.type === 'NPS' ? 10 : 5 };
      interaction = `<sliderInteraction responseIdentifier="RESPONSE" lowerBound="${range.min}" upperBound="${range.max}"${range.step === undefined ? '' : ` step="${range.step}"`}/>`;
    } else if (q.type === 'Hotspot' && q.content.multimedia) {
      cardinality = q.content.multiple ? 'multiple' : 'single';
      const regions = q.content.regions ?? [];
      values = regions.flatMap((region, i) => (region.isCorrect ? [`H${i + 1}`] : []));
      interaction = `<hotspotInteraction responseIdentifier="RESPONSE" maxChoices="${q.content.multiple ? 0 : 1}"><object data="${esc(q.content.multimedia)}" type="image/png"/>${regions
        .map((r, i) => {
          const coords =
            r.shape === 'rect'
              ? [r.coords[0], r.coords[1], r.coords[0] + r.coords[2], r.coords[1] + r.coords[3]]
              : r.coords;
          return `<hotspotChoice identifier="H${i + 1}" shape="${r.shape === 'polygon' ? 'poly' : r.shape}" coords="${coords.join(',')}"/>`;
        })
        .join('')}</hotspotInteraction>`;
    } else if (q.type === 'Matching' || q.type === 'Matrix') {
      cardinality = 'multiple';
      base = 'directedPair';
      const pairs = q.content.pairs ?? [];
      const targets = [
        ...new Set([
          ...(q.content.columns ?? q.content.targets ?? []),
          ...pairs.map((p) => p.right),
        ]),
      ];
      values = pairs.map((p, i) => `L${i + 1} R${targets.indexOf(p.right) + 1}`);
      interaction = `<matchInteraction responseIdentifier="RESPONSE" maxAssociations="${pairs.length}"><simpleMatchSet>${pairs.map((p, i) => `<simpleAssociableChoice identifier="L${i + 1}" matchMax="1">${esc(p.left)}</simpleAssociableChoice>`).join('')}</simpleMatchSet><simpleMatchSet>${targets.map((target, i) => `<simpleAssociableChoice identifier="R${i + 1}" matchMax="${q.type === 'Matrix' ? 0 : 1}">${esc(target)}</simpleAssociableChoice>`).join('')}</simpleMatchSet></matchInteraction>`;
    } else {
      skipped.push({ key: q.key, type: q.type, reason: 'Unsupported question type' });
      continue;
    }
    if (
      !processing &&
      values.length &&
      q.check?.method !== CheckMethod.Manual &&
      q.check?.method !== CheckMethod.AI
    ) {
      processing = `<responseProcessing><responseCondition><responseIf><match><variable identifier="RESPONSE"/><correct identifier="RESPONSE"/></match><setOutcomeValue identifier="SCORE"><baseValue baseType="float">${q.points ?? 1}</baseValue></setOutcomeValue></responseIf></responseCondition></responseProcessing>`;
    }
    const feedback = Object.entries(q.content.feedback ?? {}).filter(([, text]) => !!text);
    if (feedback.length && processing) {
      const set = (id: string) =>
        `<setOutcomeValue identifier="FEEDBACK"><baseValue baseType="identifier">${id}</baseValue></setOutcomeValue>`;
      const condition = `<responseCondition><responseIf><gte><variable identifier="SCORE"/><variable identifier="MAXSCORE"/></gte>${set('correct')}</responseIf><responseElseIf><gt><variable identifier="SCORE"/><baseValue baseType="float">0</baseValue></gt>${set('partial')}</responseElseIf><responseElse>${set('incorrect')}</responseElse></responseCondition>`;
      processing = processing.replace('</responseProcessing>', `${condition}</responseProcessing>`);
    }
    if (
      q.type === 'Dropdown' ||
      q.type === 'Numeric' ||
      (q.type === 'Free-Text' &&
        q.check?.method !== CheckMethod.Manual &&
        q.check?.method !== CheckMethod.AI)
    ) {
      interaction = `<p>${interaction}</p>`;
    }
    const file = `${id}.xml`;
    refByKey.set(String(q.key), `<assessmentItemRef identifier="${id}ref" href="${file}"/>`);
    resources.push(
      `<resource identifier="${id}" type="imsqti_item_xmlv2p1" href="${file}"><file href="${file}"/></resource>`,
    );
    files[file] =
      `<?xml version="1.0" encoding="UTF-8"?><assessmentItem xmlns="http://www.imsglobal.org/xsd/imsqti_v2p1" identifier="${id}" title="${esc(q.key)}" adaptive="false" timeDependent="false">${declarations || `<responseDeclaration identifier="RESPONSE" cardinality="${cardinality}" baseType="${base}">${values.length ? `<correctResponse>${values.map((v) => `<value>${esc(v)}</value>`).join('')}</correctResponse>` : ''}</responseDeclaration>`}<outcomeDeclaration identifier="SCORE" cardinality="single" baseType="float"><defaultValue><value>0</value></defaultValue></outcomeDeclaration><outcomeDeclaration identifier="MAXSCORE" cardinality="single" baseType="float"><defaultValue><value>${q.points ?? 1}</value></defaultValue></outcomeDeclaration>${feedback.length ? '<outcomeDeclaration identifier="FEEDBACK" cardinality="single" baseType="identifier"/>' : ''}<itemBody><p>${esc(q.content.text)}</p>${interaction}</itemBody>${processing}${feedback.map(([key, text]) => `<modalFeedback outcomeIdentifier="FEEDBACK" identifier="${esc(key)}" showHide="show"><p>${esc(text)}</p></modalFeedback>`).join('')}</assessmentItem>`;
  }
  const flow = doc.questionnaire.pool;
  refs.push(
    ...(flow?.length
      ? flow.flatMap((node) => {
          const ref = node.type === 'question' ? refByKey.get(String(node.question)) : undefined;
          return ref ? [ref] : [];
        })
      : [...refByKey.values()]),
  );
  files['test.xml'] =
    `<?xml version="1.0" encoding="UTF-8"?><assessmentTest xmlns="http://www.imsglobal.org/xsd/imsqti_v2p1" identifier="test" title="${esc(doc.questionnaire.name)}"><testPart identifier="part" navigationMode="linear" submissionMode="individual"><assessmentSection identifier="section" title="Questions" visible="true">${refs.join('')}</assessmentSection></testPart></assessmentTest>`;
  files['imsmanifest.xml'] =
    `<?xml version="1.0" encoding="UTF-8"?><manifest xmlns="http://www.imsglobal.org/xsd/imscp_v1p1" identifier="qml"><organizations/><resources><resource identifier="test" type="imsqti_test_xmlv2p1" href="test.xml"><file href="test.xml"/></resource>${resources.join('')}</resources></manifest>`;
  return { files, skipped };
}

export function fromQti(files: Record<string, string>): QmlDocument {
  const questions: QmlDocument['questions'] = [];
  let name = 'Imported QTI';
  const order: string[] = [];
  for (const xml of Object.values(files)) {
    const root: Xml = parser.parse(xml);
    const test = root.assessmentTest as Xml | undefined;
    if (test) {
      name = String(test['@title'] ?? name);
      for (const part of list<Xml>(test.testPart))
        for (const section of list<Xml>(part.assessmentSection))
          for (const ref of list<Xml>(section.assessmentItemRef)) order.push(String(ref['@href']));
    }
  }
  const paths = order.length ? order : Object.keys(files);
  for (const path of paths) {
    if (!files[path]) continue;
    const item = (parser.parse(files[path]) as Xml).assessmentItem as Xml | undefined;
    if (!item) continue;
    const body = item.itemBody ?? {};
    const textEntries = descendants(body, 'textEntryInteraction');
    const inline = {
      inlineChoiceInteraction: descendants(body, 'inlineChoiceInteraction')[0],
      textEntryInteraction: textEntries[0],
    };
    const declaration = list<Xml>(item.responseDeclaration)[0] ?? {};
    const correct = list<string>(declaration.correctResponse?.value).map(String);
    const points = list<Xml>(item.outcomeDeclaration).find((d) => d['@identifier'] === 'MAXSCORE')
      ?.defaultValue?.value;
    const content: QmlDocument['questions'][number]['content'] = {
      text: list<Xml>(body.p)
        .map((p) => (typeof p === 'string' ? p : String(p?.['#text'] ?? '')))
        .filter(Boolean)
        .join(' '),
    };
    for (const modal of list<Xml>(item.modalFeedback)) {
      const id = String(modal['@identifier'] ?? '').toLowerCase();
      if (id === 'correct' || id === 'incorrect' || id === 'partial') {
        content.feedback ??= {};
        content.feedback[id] = String(modal.p?.['#text'] ?? modal.p ?? modal['#text'] ?? '');
      }
    }
    let type = '';
    let check: QmlDocument['questions'][number]['check'];
    const choice =
      body.choiceInteraction ??
      body.inlineChoiceInteraction ??
      inline?.inlineChoiceInteraction ??
      body.orderInteraction;
    if (!content.text && choice?.prompt)
      content.text = String(choice.prompt['#text'] ?? choice.prompt);
    if (choice) {
      type = body.orderInteraction
        ? 'Ranking'
        : body.inlineChoiceInteraction || inline?.inlineChoiceInteraction
          ? 'Dropdown'
          : /^yesno\d+$/.test(String(item['@identifier']))
            ? 'Yes-No'
            : 'MCQ';
      const opts = list<Xml>(choice.simpleChoice ?? choice.inlineChoice);
      content.answers = opts.map((o) => ({
        id: String(o['@identifier']),
        answerText: String(o['#text'] ?? ''),
        isCorrect: correct.includes(String(o['@identifier'])),
      }));
      content.multiple = declaration['@cardinality'] === 'multiple';
    } else if (body.matchInteraction) {
      type = list<Xml>(
        list<Xml>(body.matchInteraction.simpleMatchSet)[1]?.simpleAssociableChoice,
      ).some((choice) => Number(choice['@matchMax']) !== 1)
        ? 'Matrix'
        : 'Matching';
      const sets = list<Xml>(body.matchInteraction.simpleMatchSet);
      const left = list<Xml>(sets[0]?.simpleAssociableChoice);
      const right = list<Xml>(sets[1]?.simpleAssociableChoice);
      content.pairs = correct.map((v) => {
        const [l, r] = v.split(' ');
        return {
          left: String(left.find((x) => x['@identifier'] === l)?.['#text'] ?? ''),
          right: String(right.find((x) => x['@identifier'] === r)?.['#text'] ?? ''),
        };
      });
      if (type === 'Matrix') {
        content.rows = left.map((x) => String(x['#text'] ?? ''));
        content.columns = right.map((x) => String(x['#text'] ?? ''));
      } else {
        content.targets = right.map((x) => String(x['#text'] ?? ''));
      }
    } else if (body.sliderInteraction) {
      const id = String(item['@identifier'] ?? '');
      type = /^qml_rating\d+$/.test(id) ? 'Rating' : /^qml_nps\d+$/.test(id) ? 'NPS' : 'Slider';
      content.range = {
        min: Number(body.sliderInteraction['@lowerBound']),
        max: Number(body.sliderInteraction['@upperBound']),
        ...(body.sliderInteraction['@step'] === undefined
          ? {}
          : { step: Number(body.sliderInteraction['@step']) }),
      };
      content.answers = correct.map((answerText) => ({ answerText }));
    } else if (body.hotspotInteraction) {
      type = 'Hotspot';
      const hotspot = body.hotspotInteraction;
      content.multimedia = String(hotspot.object?.['@data'] ?? '');
      content.multiple = declaration['@cardinality'] === 'multiple';
      content.regions = list<Xml>(hotspot.hotspotChoice).map((region) => {
        const coords = String(region['@coords'])
          .split(/[,\s]+/)
          .map(Number);
        const shape = region['@shape'] === 'poly' ? 'polygon' : region['@shape'];
        if (shape === 'rect') {
          coords[2] -= coords[0];
          coords[3] -= coords[1];
        }
        return {
          id: String(region['@identifier']),
          shape,
          coords,
          isCorrect: correct.includes(String(region['@identifier'])),
        };
      });
    } else if (
      textEntries.length > 1 ||
      String(textEntries[0]?.['@responseIdentifier'] ?? '').startsWith('BLANK')
    ) {
      type = 'Fill-in-the-Blank';
      const declarations = list<Xml>(item.responseDeclaration);
      content.blanks = textEntries.map((entry) => {
        const decl = declarations.find((d) => d['@identifier'] === entry['@responseIdentifier']);
        const mapped = list<Xml>(decl?.mapping?.mapEntry).filter(
          (m) => Number(m['@mappedValue']) > 0,
        );
        return mapped.length
          ? mapped.map((m) => String(m['@mapKey']))
          : list<string>(decl?.correctResponse?.value).map(String);
      });
    } else if (
      body.textEntryInteraction !== undefined ||
      inline?.textEntryInteraction !== undefined ||
      body.extendedTextInteraction !== undefined
    ) {
      type = declaration['@baseType'] === 'float' ? 'Numeric' : 'Free-Text';
      content.answers = correct.map((answerText) => ({ answerText }));
      if (body.extendedTextInteraction !== undefined)
        check = {
          method: /^qml_ai\d+$/.test(String(item['@identifier']))
            ? CheckMethod.AI
            : CheckMethod.Manual,
        };
      else if (type === 'Numeric')
        check = {
          tolerance: Number(
            item.responseProcessing?.responseCondition?.responseIf?.equal?.['@tolerance'] ?? 0,
          ),
        };
      else check = { method: CheckMethod.Exact };
    } else continue;
    questions.push({
      key: String(item['@title'] ?? item['@identifier']),
      type,
      content,
      check,
      points: points === undefined ? undefined : Number(points),
    });
  }
  return {
    qml: QML_VERSION,
    questionnaire: {
      name,
      type: 'Questionnaire',
      pool: questions.map((q) => ({ type: PathNodeType.Question, question: q.key })),
    },
    questions,
  };
}
