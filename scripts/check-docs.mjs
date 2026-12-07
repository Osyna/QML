import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
require('ts-node/register/transpile-only');
const { QmlEngine, validateDocument, builtinHandlers } = require('../src/core/index.ts');
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
function files(dir, suffix) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    return entry.isDirectory()
      ? entry.name.startsWith('.')
        ? []
        : files(path, suffix)
      : path.endsWith(suffix)
        ? [path]
        : [];
  });
}
const src = files('src', '.ts').filter((p) => !p.endsWith('.spec.ts'));
const pages = files('docs', '.md');
const hand = pages
  .filter((p) => p !== 'docs/reference/http-api.md')
  .map(read)
  .join('\n');
const openapi = JSON.parse(read('openapi.json'));
const routes = new Set();
for (const [path, methods] of Object.entries(openapi.paths))
  for (const method of Object.keys(methods)) {
    if (/^(get|post|put|patch|delete|options|head)$/i.test(method))
      routes.add(`${method.toUpperCase()} ${path.replace(/\{([^}]+)\}/g, ':$1')}`);
  }
const env = new Set();
const errors = new Set();
const events = new Set();
function decorators(node) {
  return ts.canHaveDecorators(node) ? ts.getDecorators(node) || [] : [];
}
function dec(node, name) {
  return decorators(node).find(
    (d) => ts.isCallExpression(d.expression) && d.expression.expression.getText() === name,
  );
}
function argument(decorator) {
  const a = decorator?.expression.arguments[0];
  return a && ts.isStringLiteral(a) ? a.text : '';
}
for (const path of src) {
  const text = read(path);
  const tree = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  for (const match of text.matchAll(
    /(?:\bconfig|this\.config)\.get(?:<[^>]+>)?\(\s*['"]([A-Z][A-Z0-9_]*)['"]|\bprocess\.env\.([A-Z][A-Z0-9_]*)|\benv\(\s*['"]([A-Z][A-Z0-9_]*)['"]/g,
  ))
    env.add(match[1] || match[2] || match[3]);
  if (path === 'src/common/env.validation.ts')
    for (const match of text.matchAll(/(?:['"]([A-Z][A-Z0-9_]+)['"]|\benv\.([A-Z][A-Z0-9_]+))/g))
      env.add(match[1] || match[2]);
  if (/process\.env\[ENV\[/.test(text)) {
    const declaration = tree.statements.find(
      (s) =>
        ts.isVariableStatement(s) &&
        s.declarationList.declarations.some((d) => d.name.getText(tree) === 'ENV'),
    );
    if (declaration)
      for (const match of declaration.getText(tree).matchAll(/['"]([A-Z][A-Z0-9_]+)['"]/g))
        env.add(match[1]);
  }
  if (path === 'src/core/errors.ts')
    for (const match of text.matchAll(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b/g)) errors.add(match[0]);
  function visit(node) {
    if (ts.isClassDeclaration(node) && dec(node, 'Controller')) {
      const base = argument(dec(node, 'Controller'));
      const excluded = !!dec(node, 'ApiExcludeController');
      for (const member of node.members)
        for (const method of ['Get', 'Post', 'Put', 'Patch', 'Delete', 'Options', 'Head']) {
          const route = dec(member, method);
          if (route && (excluded || dec(member, 'ApiExcludeEndpoint')))
            routes.add(
              `${method.toUpperCase()} /${[base, argument(route)].filter(Boolean).join('/')}`,
            );
        }
    }
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(tree) === 'code' &&
      ts.isStringLiteral(node.initializer) &&
      /^[A-Z][A-Z0-9_]+$/.test(node.initializer.text)
    )
      errors.add(node.initializer.text);
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(tree) === 'apiError' &&
      ts.isStringLiteral(node.arguments[1])
    )
      errors.add(node.arguments[1].text);
    if (ts.isTypeAliasDeclaration(node) && node.name.text === 'QmlEvent')
      for (const match of node.getText(tree).matchAll(/'([^']+)'/g)) events.add(match[1]);
    ts.forEachChild(node, visit);
  }
  visit(tree);
}
// NODE_ENV is runtime configuration, not an internal-only exception. No contract items are ignored.
const checks = [
  ['Routes (hand-written pages)', [...routes].filter((v) => !hand.includes('`' + v + '`'))],
  [
    'Environment variables (docs/operations/configuration.md)',
    [...env].filter((v) => !read('docs/operations/configuration.md').includes('`' + v + '`')),
  ],
  [
    'Error codes (docs/reference/errors.md)',
    [...errors].filter((v) => !read('docs/reference/errors.md').includes('`' + v + '`')),
  ],
  [
    'Question type headings (docs/authoring/question-types.md)',
    builtinHandlers
      .map((h) => h.type)
      .filter((v) => !read('docs/authoring/question-types.md').split(/\r?\n/).includes(`### ${v}`)),
  ],
  [
    'Webhook events (docs/reference/webhook-events.md)',
    [...events].filter((v) => !read('docs/reference/webhook-events.md').includes('`' + v + '`')),
  ],
];
const sidebarText =
  read('docs/.vitepress/config.mts').split('sidebar:')[1]?.split('],\n  },')[0] || '';
const sidebar = new Set(
  [...sidebarText.matchAll(/link:\s*['"]([^'"]+)['"]/g)].map((m) => `docs${m[1]}.md`),
);
const sidebarProblems = [
  ...[...sidebar].filter((p) => !pages.includes(p)).map((p) => `sidebar target missing: ${p}`),
  ...pages
    .filter((p) => p !== 'docs/index.md' && !sidebar.has(p))
    .map((p) => `not in sidebar: ${p}`),
];
const rawInterpolation = [];
const unknownRoutes = [];
const unknownEnv = [];
const prefixes = new Set(
  [...env].filter((name) => name.includes('_')).map((name) => name.split('_')[0]),
);
// These are a release-tool environment variable and a Nest injection token, not app configuration.
const nonAppNames = new Set(['NODE_AUTH_TOKEN', 'MEDIA_GATE']);
const matchesRoute = (route) =>
  [...routes].some((known) => {
    const [method, path] = known.split(' ');
    const [actualMethod, actualPath] = route.split(' ');
    const expected = path.split('/');
    const actual = actualPath.split('/');
    return (
      method === actualMethod &&
      expected.length === actual.length &&
      expected.every((part, i) => (part.startsWith(':') ? !!actual[i] : part === actual[i]))
    );
  });
for (const page of pages.filter((p) => p !== 'docs/reference/http-api.md')) {
  let fence = '';
  for (const [index, line] of read(page).split(/\r?\n/).entries()) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1][0];
      else if (marker[1][0] === fence) fence = '';
      continue;
    }
    const where = `${page}:${index + 1}`;
    if (!fence && line.replace(/(`+).*?\1/g, '').includes('{{')) rawInterpolation.push(where);
    for (const match of line.matchAll(
      /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/[A-Za-z0-9._~:/{}-]*)/g,
    )) {
      const route = `${match[1]} ${match[2].replace(/[.,;]+$/, '').replace(/\{([^}]+)\}/g, ':$1')}`;
      if (!matchesRoute(route)) unknownRoutes.push(`${where}: ${route}`);
    }
    for (const match of line.matchAll(/`([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)`/g)) {
      const name = match[1];
      const configTable =
        page === 'docs/operations/configuration.md' && /^\s*\|\s*`[A-Z][A-Z0-9_]+`/.test(line);
      if (
        (configTable || prefixes.has(name.split('_')[0])) &&
        !env.has(name) &&
        !errors.has(name) &&
        !nonAppNames.has(name)
      )
        unknownEnv.push(`${where}: ${name}`);
    }
  }
}
checks.push(
  ['Raw Vue interpolation', rawInterpolation],
  ['Sidebar coverage', sidebarProblems],
  ['Unknown routes in hand-written pages', unknownRoutes],
  ['Unknown environment variables', unknownEnv],
);
const examples = [];
const engine = new QmlEngine();
for (const page of pages) {
  const text = read(page);
  const re = /<!--\s*qml:(question|questionnaire)\s*-->\s*\r?\n```json\s*\r?\n([\s\S]*?)\r?\n```/g;
  for (const match of text.matchAll(re)) {
    const line = text.slice(0, match.index).split('\n').length;
    try {
      const value = JSON.parse(match[2]);
      const issues =
        match[1] === 'question' ? engine.validateQuestion(value) : validateDocument(engine, value);
      if (issues.length) examples.push(`${page}:${line}: ${JSON.stringify(issues)}`);
    } catch (error) {
      examples.push(`${page}:${line}: ${error.message}`);
    }
  }
}
checks.push(['QML examples', examples]);
let failed = false;
for (const [name, missing] of checks) {
  const unique = [...new Set(missing)].sort();
  console.log(`${name}: ${unique.length ? `${unique.length} missing/invalid` : 'OK'}`);
  for (const item of unique) console.log(`  - ${item}`);
  failed ||= unique.length > 0;
}
if (failed) process.exitCode = 1;
