import { QmlError } from './errors';

type Scope = Record<string, unknown>;
type Expr = (scope: Scope) => any;
const functions: Record<string, (...args: any[]) => any> = {
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  sqrt: Math.sqrt,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  log: Math.log,
  exp: Math.exp,
  len: (v: any) => v?.length ?? 0,
  contains: (v: any, item: unknown) =>
    typeof v === 'string' || Array.isArray(v) ? v.includes(item as never) : false,
};
const precedence: Record<string, number> = {
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '<': 4,
  '<=': 4,
  '>': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
  '^': 7,
};
const invalid = (): never => {
  throw new QmlError('INVALID_DEFINITION', 'Invalid expression');
};

export function compileExpression(
  source: string,
  options: { math?: boolean } = {},
): (scope: Scope) => unknown {
  if (typeof source !== 'string' || source.length > 10000) return invalid();
  const tokens: string[] = [];
  const pattern =
    /\s*(?:(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z_][\w]*(?:\.[\w]+)*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\|\||&&|==|!=|<=|>=|[+\-*/%^!<>()?:,]))/gy;
  let pos = 0;
  while (pos < source.length) {
    if (!source.slice(pos).trim()) break;
    pattern.lastIndex = pos;
    const match = pattern.exec(source);
    if (!match) return invalid();
    tokens.push(match[1] ?? match[2] ?? match[3] ?? match[4]);
    pos = pattern.lastIndex;
  }
  let index = 0;
  let depth = 0;
  const parse = (min = 0): Expr => {
    if (++depth > 200) return invalid();
    const token = tokens[index++];
    let left: Expr;
    if (token === '-' || token === '!') {
      const operand = parse(7);
      left = token === '-' ? (s) => -operand(s) : (s) => !operand(s);
    } else if (token === '(') {
      left = parse();
      if (tokens[index++] !== ')') return invalid();
    } else if (token && /^(?:\d|\.\d)/.test(token)) {
      const value = Number(token);
      left = () => value;
    } else if (token && /^["']/.test(token)) {
      const value = token
        .slice(1, -1)
        .replace(/\\(.)/g, (_, c: string) => ({ n: '\n', r: '\r', t: '\t' })[c] ?? c);
      left = () => value;
    } else if (token && /^[A-Za-z_]/.test(token)) {
      if (tokens[index] === '(' && Object.prototype.hasOwnProperty.call(functions, token)) {
        index++;
        const args: Expr[] = [];
        if (tokens[index] !== ')') {
          do {
            args.push(parse());
            if (tokens[index] !== ',') break;
            index++;
          } while (true);
        }
        if (tokens[index++] !== ')') return invalid();
        left = (s) => functions[token](...args.map((arg) => arg(s)));
      } else {
        const parts = token.split('.');
        if (parts.some((part) => ['__proto__', 'constructor', 'prototype'].includes(part)))
          return invalid();
        left = (s) => {
          if (token === 'true') return true;
          if (token === 'false') return false;
          if (token === 'pi') return Math.PI;
          if (token === 'e') return Math.E;
          const vars = s.vars as Scope | undefined;
          let value: unknown =
            vars && Object.prototype.hasOwnProperty.call(vars, parts[0])
              ? vars[parts[0]]
              : s[parts[0]];
          for (const part of parts.slice(1))
            value =
              value != null &&
              typeof value === 'object' &&
              Object.prototype.hasOwnProperty.call(value, part)
                ? (value as Scope)[part]
                : undefined;
          return value;
        };
      }
    } else return invalid();
    while (true) {
      let op = tokens[index];
      let implicit = false;
      if (options.math && op && (/^(?:[A-Za-z_]|\d|\.\d)/.test(op) || op === '(')) {
        op = '*';
        implicit = true;
      }
      const p = precedence[op];
      if (p === undefined || p < min) break;
      if (!implicit) index++;
      const right = parse(p + (op === '^' ? 0 : 1));
      const lhs = left;
      left = (s) => {
        const a = lhs(s);
        if (op === '&&') return a && right(s);
        if (op === '||') return a || right(s);
        const b = right(s);
        switch (op) {
          case '+':
            return a + b;
          case '-':
            return a - b;
          case '*':
            return a * b;
          case '/':
            return a / b;
          case '%':
            return a % b;
          case '^':
            return a ** b;
          case '==':
            return a === b;
          case '!=':
            return a !== b;
          case '<':
            return a < b;
          case '<=':
            return a <= b;
          case '>':
            return a > b;
          case '>=':
            return a >= b;
          default:
            return invalid();
        }
      };
    }
    if (min === 0 && tokens[index] === '?') {
      index++;
      const yes = parse();
      if (tokens[index++] !== ':') return invalid();
      const no = parse();
      const condition = left;
      left = (s) => (condition(s) ? yes(s) : no(s));
    }
    depth--;
    return left;
  };
  const expression = parse();
  if (index !== tokens.length) return invalid();
  return (scope) => {
    try {
      return expression(scope);
    } catch {
      return invalid();
    }
  };
}

export const evaluate = (source: string, scope: Scope): unknown => compileExpression(source)(scope);
