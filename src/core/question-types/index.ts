import { QuestionType as T } from '../model';
import { choiceHandler } from './choice';
import { QuestionTypeHandler } from './handler';
import { codeHandler, mathHandler, mediaHandler } from './extended';
import {
  dateHandler,
  demographicHandler,
  emailHandler,
  fileUploadHandler,
  statementHandler,
} from './record';
import { scaleHandler } from './scale';
import { hotspotHandler, mappingHandler, rankingHandler } from './structured';
import { fillInTheBlankHandler, freeTextHandler } from './text';

export * from './handler';

export const builtinHandlers: QuestionTypeHandler<any>[] = [
  freeTextHandler,
  codeHandler,
  mathHandler,
  mediaHandler,
  fillInTheBlankHandler,
  choiceHandler(T.MCQ, 'Multiple choice, single or multiple answers, weighted options'),
  choiceHandler(T.YesNo, 'Yes / No'),
  choiceHandler(T.Dropdown, 'Single choice from a dropdown list'),
  choiceHandler(T.PictureChoice, 'Choice between images (option media)'),
  choiceHandler(T.Likert, 'Agreement scale with labelled options'),
  scaleHandler(T.Numeric, 'Number answer with optional tolerance'),
  scaleHandler(T.Slider, 'Value on a continuous range'),
  scaleHandler(T.Rating, 'Star / score rating, 1-5 by default'),
  scaleHandler(T.NPS, 'Net Promoter Score, 0-10'),
  scaleHandler(T.SemanticDifferential, 'Position between two opposite adjectives, 1-7 by default'),
  rankingHandler,
  mappingHandler(T.Matching, 'Match each left item with a right item'),
  mappingHandler(T.DragAndDrop, 'Drop each item into a zone'),
  mappingHandler(T.Matrix, 'Grid: one column per row'),
  hotspotHandler,
  demographicHandler,
  dateHandler,
  emailHandler,
  fileUploadHandler,
  statementHandler,
];
