/**
 * QML core data model. Plain JSON-serialisable shapes shared by the engine,
 * the HTTP API and any client that embeds the engine (browser, mobile, edge).
 */

export enum QuestionType {
  FreeText = 'Free-Text',
  MCQ = 'MCQ',
  Rating = 'Rating',
  Likert = 'Likert',
  YesNo = 'Yes-No',
  Ranking = 'Ranking',
  Matching = 'Matching',
  FillInTheBlank = 'Fill-in-the-Blank',
  PictureChoice = 'Picture-Choice',
  Slider = 'Slider',
  Dropdown = 'Dropdown',
  SemanticDifferential = 'Semantic-Differential',
  Matrix = 'Matrix',
  Demographic = 'Demographic',
  Hotspot = 'Hotspot',
  DragAndDrop = 'Drag-and-Drop',
  Numeric = 'Numeric',
  NPS = 'NPS',
  Date = 'Date',
  Email = 'Email',
  FileUpload = 'File-Upload',
  Statement = 'Statement',
  Math = 'Math',
  Code = 'Code',
  MediaResponse = 'Media-Response',
}

export enum CheckMethod {
  AI = 'AI',
  Keywords = 'Keywords',
  Exact = 'Exact',
  Manual = 'Manual',
  Regex = 'Regex',
  Similarity = 'Similarity',
}

export enum AICheckType {
  Meaning = 'Meaning',
  SentimentalAnalysis = 'Sentimental Analysis',
  Custom = 'Custom',
}

export enum Difficulty {
  VeryEasy = 'very-easy',
  Easy = 'easy',
  Medium = 'medium',
  Hard = 'hard',
  VeryHard = 'very-hard',
}

export enum QuestionnaireType {
  Questionnaire = 'Questionnaire',
  Survey = 'Survey',
  RandomQuestions = 'RandomQuestions',
  PathBased = 'PathBased',
}

export enum PathNodeType {
  Path = 'path',
  Question = 'question',
  Break = 'break',
  End = 'end',
  Goto = 'goto',
  Pool = 'pool',
  Group = 'group',
  Set = 'set',
  If = 'if',
  Adaptive = 'adaptive',
}

/** Choice option (MCQ, Dropdown, Ranking item...) or reference answer (Free-Text, Numeric, Date). */
export interface Choice {
  /** Stable option id sent back by clients; defaults to `answerText`. */
  id?: string;
  answerText: string;
  isCorrect?: boolean;
  /** Weighted option score in [0, 1] (overrides isCorrect for partial credit). */
  score?: number;
  media?: string;
}

export interface Hint {
  hintText: string;
  cost?: number;
}

export interface Feedback {
  correct?: string;
  incorrect?: string;
  partial?: string;
}

export interface Range {
  min: number;
  max: number;
  step?: number;
  minLabel?: string;
  maxLabel?: string;
}

export interface Pair {
  left: string;
  right: string;
}

export interface Region {
  id: string;
  shape: 'circle' | 'rect' | 'polygon';
  /** circle: [cx, cy, r]; rect: [x, y, width, height]; polygon: [x1, y1, x2, y2, ...] */
  coords: number[];
  isCorrect?: boolean;
}

export interface QuestionContent {
  text: string;
  i18n?: Record<string, Partial<QuestionContent>>;
  variables?: Record<string, { min: number; max: number; step?: number } | (number | string)[]>;
  language?: string;
  starter?: string;
  tests?: { input: string; output: string; hidden?: boolean; points?: number }[];
  accept?: string[];
  maxDuration?: number;
  multimedia?: string;
  answers?: Choice[];
  hints?: Hint[];
  feedback?: Feedback;
  tags?: string[];
  /** Choice questions: allow selecting several options. */
  multiple?: boolean;
  /** Shuffle options when presenting the question. */
  shuffle?: boolean;
  /** Scale questions (Slider, Rating, NPS, Semantic-Differential, Numeric bounds). */
  range?: Range;
  /** Fill-in-the-Blank: accepted answers for each blank, in order. */
  blanks?: string[][];
  /** Matching / Drag-and-Drop / Matrix: expected left -> right mapping. */
  pairs?: Pair[];
  /** Matching / Drag-and-Drop: right-hand targets including distractors. */
  targets?: string[];
  /** Matrix rows and columns. */
  rows?: string[];
  columns?: string[];
  /** Hotspot clickable regions. */
  regions?: Region[];
}

export interface CheckConfig {
  method?: CheckMethod;
  rubric?: { id: string; criterion: string; points: number; description?: string }[];
  checkType?: AICheckType;
  /** AI / Similarity strictness in [0, 1]. */
  sensitivity?: number;
  prompt?: string;
  keywords?: string[];
  /** Regex method pattern and flags (default flags: "i"). */
  pattern?: string;
  flags?: string;
  caseSensitive?: boolean;
  /** Numeric: accepted absolute distance from the reference value. */
  tolerance?: number;
  /** Award proportional credit for partially correct answers (default true). */
  partialCredit?: boolean;
  /** Ratio in [0, 1] at which an answer counts as correct. */
  threshold?: number;
  /** Points removed for a wrong answer (negative marking). */
  penalty?: number;
}

export interface QuestionDefinition {
  id?: number | string;
  type: QuestionType | string;
  content: QuestionContent;
  check?: CheckConfig;
  points?: number;
  autoHints?: boolean;
  minChar?: number;
  maxChar?: number;
  timeLimit?: number;
  difficulty?: Difficulty | string;
  irt?: { a?: number; b: number; c?: number };
  category?: string;
}

export type QuestionRef = number | string;

/** A node of the questionnaire flow (the "pool" of Ideas.md). */
export interface PathNode {
  type: PathNodeType | `${PathNodeType}`;
  /** question / path: referenced question. */
  question?: QuestionRef;
  /** path: one branch per answer key; a branch is a node or a sequence of nodes. */
  answers?: Record<string, PathNode | PathNode[]>;
  /** Any node can carry a label, the target of `goto`. */
  label?: string;
  /** goto: label to jump to. */
  gotoLabel?: string;
  /** pool: QuestionPool id to draw random questions from. */
  pool?: number;
  /** pool / group: how many nodes to draw (default: all). */
  pick?: number;
  /** group: nodes to choose from. */
  nodes?: PathNode[];
  /** group: shuffle the drawn nodes (default true when `pick` is set). */
  shuffle?: boolean;
  set?: Record<string, string>;
  when?: string;
  then?: PathNode | PathNode[];
  else?: PathNode | PathNode[];
  start?: Difficulty;
  levels?: Record<Difficulty, QuestionRef[]>;
  seed?: number;
  model?: 'levels' | 'irt';
  minItems?: number;
  targetSe?: number;
  irt?: Record<string, { a?: number; b: number; c?: number }>;
}

export type Outcome =
  | 'correct'
  | 'incorrect'
  | 'partial'
  | 'recorded'
  | 'pending'
  | 'timeout'
  | 'skipped';

export interface HintReveal {
  index: number;
  text: string;
  cost: number;
}

export interface GradeResult {
  outcome: Outcome;
  isCorrect: boolean;
  score: number;
  maxScore: number;
  percentage: number;
  /** Human message: defined feedback, "Wrong answer" or "Sent" for surveys. */
  feedback: string;
  usedHints?: number[];
  hintCost: number;
  /** Next hint offered by autoHints after a wrong answer. */
  hint?: HintReveal;
  /** Per-part breakdown (blanks, pairs, regions...). */
  details?: unknown;
}

/** Backwards-compatible name used by the persistence layer. */
export type ValidationResult = GradeResult;

export interface Issue {
  path: string;
  message: string;
}
