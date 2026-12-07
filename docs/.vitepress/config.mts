import { defineConfig } from 'vitepress';
import { withMermaid } from 'vitepress-plugin-mermaid';

// Base path for GitHub Pages project sites (https://<owner>.github.io/QML/); override with DOCS_BASE.
const base = process.env.DOCS_BASE ?? '/QML/';

export default withMermaid(
  defineConfig({
    title: 'QML',
    description:
      'Questionnaires, surveys and exams as data: authoring, delivery, grading and integrations.',
    base,
    cleanUrls: true,
    lastUpdated: true,
    head: [['meta', { name: 'theme-color', content: '#1f6feb' }]],
    markdown: {
      lineNumbers: false,
      // QML templates use `{{ }}`; keep Vue from interpolating them inside inline code.
      config(md) {
        const render = md.renderer.rules.code_inline!;
        md.renderer.rules.code_inline = (tokens, index, options, env, self) =>
          render(tokens, index, options, env, self).replace(/^<code/, '<code v-pre');
      },
    },
    themeConfig: {
      search: { provider: 'local' },
      outline: [2, 3],
      editLink: {
        pattern: 'https://github.com/Osyna/QML/edit/main/docs/:path',
        text: 'Edit this page on GitHub',
      },
      socialLinks: [{ icon: 'github', link: 'https://github.com/Osyna/QML' }],
      nav: [
        { text: 'Guide', link: '/guide/introduction' },
        { text: 'Authoring', link: '/authoring/qml-document' },
        { text: 'Delivery', link: '/delivery/sessions' },
        { text: 'Operations', link: '/operations/configuration' },
        { text: 'Reference', link: '/reference/http-api' },
      ],
      sidebar: [
        {
          text: 'Getting started',
          items: [
            { text: 'Introduction', link: '/guide/introduction' },
            { text: 'Quick start', link: '/guide/quickstart' },
            { text: 'Core concepts', link: '/guide/concepts' },
            { text: 'Architecture', link: '/guide/architecture' },
          ],
        },
        {
          text: 'Authoring',
          items: [
            { text: 'QML documents', link: '/authoring/qml-document' },
            { text: 'Question types', link: '/authoring/question-types' },
            { text: 'Flows and adaptive testing', link: '/authoring/flows' },
            { text: 'Expressions and piping', link: '/authoring/expressions' },
            { text: 'Scoring and feedback', link: '/authoring/scoring' },
            { text: 'Visual studio', link: '/authoring/studio' },
            { text: 'Question bank', link: '/authoring/question-bank' },
            { text: 'AI question generation', link: '/authoring/ai-generation' },
            { text: 'Import and export', link: '/authoring/import-export' },
          ],
        },
        {
          text: 'Delivery',
          items: [
            { text: 'Sessions', link: '/delivery/sessions' },
            { text: 'Player web component', link: '/delivery/player' },
            { text: 'Surveys, piping and quotas', link: '/delivery/surveys' },
            { text: 'Exams and proctoring', link: '/delivery/proctoring' },
            { text: 'Certificates', link: '/delivery/certificates' },
            { text: 'Spaced repetition', link: '/delivery/practice' },
            { text: 'Media and uploads', link: '/delivery/media' },
          ],
        },
        {
          text: 'Grading',
          items: [
            { text: 'Manual review', link: '/grading/manual-review' },
            { text: 'Moderation and peer review', link: '/grading/moderation' },
            { text: 'AI grading and transcription', link: '/grading/ai-grading' },
            { text: 'Code questions', link: '/grading/code-questions' },
          ],
        },
        {
          text: 'Integrations',
          items: [
            { text: 'Webhooks', link: '/integrations/webhooks' },
            { text: 'LTI 1.3', link: '/integrations/lti' },
            { text: 'xAPI', link: '/integrations/xapi' },
            { text: 'Analytics and reports', link: '/integrations/analytics' },
          ],
        },
        {
          text: 'Platform',
          items: [
            { text: 'Tenants, keys and roles', link: '/platform/tenants-and-keys' },
            { text: 'Respondent identity', link: '/platform/user-tokens' },
            { text: 'Security model', link: '/platform/security' },
            { text: 'Privacy and retention', link: '/platform/privacy' },
            { text: 'Localization', link: '/platform/localization' },
          ],
        },
        {
          text: 'Operations',
          items: [
            { text: 'Configuration', link: '/operations/configuration' },
            { text: 'Deployment', link: '/operations/deployment' },
            { text: 'Docker', link: '/operations/docker' },
            { text: 'Scaling and Redis', link: '/operations/scaling' },
            { text: 'Observability', link: '/operations/observability' },
            { text: 'Key and secret rotation', link: '/operations/rotation' },
            { text: 'Database and migrations', link: '/operations/database' },
            { text: 'Performance', link: '/operations/performance' },
            { text: 'Troubleshooting', link: '/operations/troubleshooting' },
          ],
        },
        {
          text: 'SDKs',
          items: [
            { text: '@qml/core engine', link: '/sdk/core' },
            { text: '@qml/client', link: '/sdk/client' },
            { text: '@qml/player', link: '/sdk/player' },
          ],
        },
        {
          text: 'Reference',
          items: [
            { text: 'HTTP API', link: '/reference/http-api' },
            { text: 'Error codes', link: '/reference/errors' },
            { text: 'Webhook payloads', link: '/reference/webhook-events' },
            { text: 'npm scripts', link: '/reference/scripts' },
          ],
        },
        {
          text: 'Contributing',
          items: [
            { text: 'Development setup', link: '/contributing/development' },
            { text: 'Testing', link: '/contributing/testing' },
            { text: 'Releasing', link: '/contributing/releasing' },
            { text: 'Changelog', link: '/contributing/changelog' },
          ],
        },
      ],
    },
  }),
);
