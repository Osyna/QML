# Player web component

`<qml-player>` is a browser custom element with an open shadow root. It starts or resumes a server session, or runs a fetched QML document in memory. Load the bundle before creating the element, or set its attributes before the custom element is registered.

## Start a session

Create and publish a questionnaire as shown in [sessions](/delivery/sessions#worked-single-question-attempt), then replace the origin and ID below. The listener is attached before the element connects so it cannot miss the start event.

```html
<script type="module">
  import 'https://api.example.com/player/qml-player.js';

  const player = document.createElement('qml-player');
  player.setAttribute('api', 'https://api.example.com');
  player.setAttribute('questionnaire', '1');
  player.setAttribute('locale', 'en');
  player.addEventListener('qml-start', event => {
    // Store the ID and token securely if the respondent needs to resume.
    console.log('Started session', event.detail.id);
  });
  player.addEventListener('qml-answer', event => console.log('Answer', event.detail));
  player.addEventListener('qml-complete', event => console.log('Results', event.detail));
  document.body.append(player);
</script>
```

```mermaid
flowchart TD
  A[Connect player] --> B{document attribute?}
  B -->|yes| C[Fetch document and create in-memory session]
  B -->|no| D{session attribute present?}
  D -->|yes| E[Fetch existing session with token]
  D -->|no| F[Start session for questionnaire]
  C --> G[Emit qml-start and render]
  E --> G
  F --> G
  G --> H[Submit answer]
  H --> I[Emit qml-answer]
  I -->|active| G2[Render question or retry] --> H
  I -->|closed| J[Fetch or calculate results]
  J --> K[Render results and emit qml-complete]
```

A session token is a credential: do not log it, place it in analytics, or expose it to another user. The example logs only the session ID. An embedding application that logs complete event details should consider whether answers and results contain personal information.

## Attributes

All attributes are strings. Initialization runs on connection; there is no attribute-change observer. Set initial values before connection and create a fresh element to switch sessions or documents. The `document` mode takes precedence, followed by `session` if present, even if its value is empty.

| Attribute | Type | Default | Constraints and effect |
| --- | --- | --- | --- |
| `api` | URL string | Empty | API base; an empty value uses the page origin. One trailing slash is removed. |
| `questionnaire` | Numeric string | None | Converted with `Number()` for a new session; provide an existing published questionnaire ID. |
| `user-token` | String | None | Signed respondent token included in a new session request; not the session token. |
| `metadata` | JSON string | None | A JSON object included in a new session; invalid JSON, arrays, null and non-objects are ignored. |
| `locale` | String | None | Sent when starting a session; labels use French if lowercased value starts with `fr`, otherwise English. Server content localization follows the session locale. |
| `session` | String | Absent | Presence selects resume; value is URL-encoded for the initial fetch. |
| `token` | String | Empty | Session credential for resume; sent as `x-session-token`. |
| `document` | URL string | Absent | A truthy value is fetched as JSON and executed locally; no server session is created. |
| `theme` | String | Default palette | Exactly `high-contrast` selects the high-contrast palette. |

### Properties and methods

The element exposes ordinary `HTMLElement` properties and methods, including `setAttribute`, `addEventListener`, `remove` and `shadowRoot`. It defines no additional public control properties or methods. Do not rely on implementation-private members or modify the shadow tree to control session state.

### Events

Events are `CustomEvent`s dispatched on the element with `bubbles: true` and `composed: true`. Subscribe before connecting the element. There is no custom error event; errors appear in the rendered UI.

| Event | `detail` | When |
| --- | --- | --- |
| `qml-start` | The session view spread into an object, plus `token` when present. Online views can contain `id`, `status`, `step`, `attempt`, `progress`, `question`, timestamps, `draft`, and `proctoring`; a newly created session includes its credential. Local views use `id: 0`. | After start, resume or local initialization succeeds, before rendering the first view. |
| `qml-answer` | Answer response: `result`, `retry`, optional `hint`, and `session`; additional fields depend on engine/server response. | After a successful submitted answer, including a retry, before the next view or results renders. |
| `qml-complete` | Results object; online fields and visibility depend on server settings. Local results contain `status`, `questionnaireName`, scores, percentage, `passed`, `pendingReview`, counts and `results`. | After a non-active view's results are obtained and rendered. A resumed closed session also emits it. |

For exact online response fields and errors see [sessions](/delivery/sessions). Events can contain answers, feedback, scores and tokens; scope listeners and telemetry accordingly. An initialization error, failed answer, failed results fetch or failed upload does not emit a corresponding failure event.


In a local Chromium run against the example questionnaire, choosing `y` produced this `qml-answer` detail (timestamps vary):

```json
{
  "result": {"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Bonne réponse","hintCost":0,"usedHints":[]},
  "retry": false,
  "session": {"id":1,"questionnaireId":1,"version":1,"userId":null,"metadata":null,"locale":"fr","status":"completed","step":1,"progress":{"answered":1,"total":1},"score":{"total":1,"max":1},"attempt":0,"startedAt":"2026-12-07T11:07:24.000Z","completedAt":"2026-12-07T11:07:24.661Z"}
}
```

The following `qml-complete` detail was observed for that same attempt:

```json
{
  "sessionId":1,"questionnaireId":1,"questionnaireName":"Delivery example","version":1,
  "userId":null,"metadata":null,"status":"completed","totalScore":1,"maxScore":1,
  "percentage":100,"passed":true,"pendingReview":0,"message":null,
  "questionsAnswered":1,"totalQuestions":1,"totalTimeSpent":0.026,
  "results":[{"step":0,"questionId":1,"questionText":"Choose yes","userAnswer":["y"],
    "validationResult":{"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Bonne réponse","hintCost":0,"usedHints":[]},"correctAnswer":["y"]}],
  "startedAt":"2026-12-07T11:07:24.000Z","completedAt":"2026-12-07T11:07:24.661Z"
}
```

## Embed in frameworks

Load the player on the client; the module requires browser globals. Native custom events should be handled as DOM events, not assumed to be framework-synthetic events.

::: code-group

```jsx [React]
import { useEffect, useRef } from 'react';
import '@qml/player';

export function Player() {
  const host = useRef(null);
  useEffect(() => {
    const player = document.createElement('qml-player');
    player.setAttribute('api', 'https://api.example.com');
    player.setAttribute('questionnaire', '1');
    const complete = event => console.log(event.detail);
    player.addEventListener('qml-complete', complete);
    host.current.append(player);
    return () => { player.removeEventListener('qml-complete', complete); player.remove(); };
  }, []);
  return <div ref={host} />;
}
```

```vue [Vue]
<script setup>
import '@qml/player';
function completed(event) { console.log(event.detail); }
</script>
<template>
  <qml-player api="https://api.example.com" questionnaire="1" @qml-complete="completed" />
</template>
```

```ts [Angular]
import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import '@qml/player';

@Component({
  selector: 'app-player',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `<qml-player api="https://api.example.com" questionnaire="1"
    (qml-complete)="completed($event)"></qml-player>`,
})
export class PlayerComponent {
  completed(event: Event) { console.log((event as CustomEvent).detail); }
}
```

:::

For Vue, configure the compiler's `isCustomElement` to recognize `qml-player` where necessary. For SSR or pre-rendering, import and mount the player only on the client; the React example is intended for a client-only module. Framework lifecycle policies that mount, remove and remount a player can start multiple sessions; preserve the session ID and token when resumption is intended.

## Resume and drafts

Save the `id` and `token` from `qml-start` in your application's secure session handling. Re-create the element with `session` and `token` instead of `questionnaire`; the player fetches the latest view and restores `draft.userAnswer` when provided.

```html
<qml-player api="https://api.example.com" session="123" token="SESSION_TOKEN"></qml-player>
<script type="module" src="https://api.example.com/player/qml-player.js"></script>
```

Online input is debounced for one second before a draft save. An answer cancels the pending debounce, waits for an already-started save, then submits the current value; unsent changes can be lost on disconnect or navigation. Draft failures are shown in the notice and are not an offline queue. A draft does not advance the session. See [draft semantics](/delivery/sessions#drafts).

The player generates a UUID in origin-scoped `localStorage` under `qml-device` and sends it in `x-qml-device` for requests whose path starts with `/sessions`. It reuses that ID for later elements at the same origin. Clearing storage, changing browser profile or origin, or blocking storage changes or prevents this identity; device-locked sessions may then fail to resume. Protect storage access and see [proctoring](/delivery/proctoring).

## Local document mode and connectivity

```html
<qml-player document="/questionnaires/practice.json" locale="en"></qml-player>
<script type="module" src="/player/qml-player.js"></script>
```

The document must be fetchable when the element starts. After fetching, the bundled engine handles answers, hints and results in memory without a server session. Reloading or removing the element loses progress; there is no persistence, background synchronization, server-side draft, upload or integrity recording. Local mode is not a fallback or offline queue for a disconnected online session. A document sent to the browser can reveal answer keys, so do not use local mode for secret assessments.

Online requests need connectivity throughout the session. Network and API failures appear in the UI; there is no general automatic retry or guaranteed delivery on page close.

## Integrity events

When the online session view has `proctoring.recordEvents`, the player listens for window `blur`, `focus`, `resize`, document `visibilitychange`, `paste`, `copy`, and `fullscreenchange`. Visibility maps to `visibility-hidden` or `visibility-visible`; leaving fullscreen maps to `fullscreen-exit`, while entering it records nothing. Each entry has `type` and an ISO timestamp `at`; the player does not capture pasted or copied content.

| Setting | Type | Default | Constraint and effect |
| --- | --- | --- | --- |
| Flush interval | milliseconds | 5000 | Also flushes when queued events reach 100, before an answer, on completion and on disconnect. |
| Batch size | events | Up to 100 | Batches are serialized; a failed batch is restored to the front of the in-memory queue. |
| Retention | In-memory queue | Until sent or element is lost | A later flush may retry failures, but navigation or process termination can lose events; disconnect starts a flush without waiting for it. |

Activity collection is disclosed in the UI in English. See [proctoring](/delivery/proctoring) for server controls and privacy considerations.

## Uploads and audio

For `File-Upload` and `Media-Response`, selecting a file starts an online upload. The player requests an upload target, sends the file with the returned method, URL and headers using `XMLHttpRequest`, reports computable progress, and marks the upload complete before submitting an answer. Upload failures are shown in the notice; selecting another file retries the flow. Submission waits for the current upload and requires a successful uploaded value. See [media](/delivery/media) for server limits, authentication and storage configuration.

The player sends the session ID and the current question ID when creating an upload, so the server enforces the question's `accept` restriction (415 on mismatch); the file input's `accept` attribute only pre-filters the browser's file picker. See [upload restrictions](/delivery/media#upload-flow).

```mermaid
sequenceDiagram
  participant P as Player
  participant A as QML API
  participant S as Upload target
  P->>A: Request upload target with session and file metadata
  A-->>P: URL, method, headers and media ID
  P->>S: Upload file with progress
  P->>A: Mark media complete
  P->>A: Submit answer referencing uploaded media
```

`Media-Response` additionally offers recording when `getUserMedia` and `MediaRecorder` are available. Start requests microphone permission; stop ends the recording, stops its tracks and uploads a `recording.webm` file with the recorder's MIME type, falling back to `audio/webm`. An optional transcript is sent with the media response. Browser permission, a secure context, appropriate Permissions Policy, supported codecs and server MIME limits all matter. Local document mode cannot upload recorded or selected files.

## Appearance

The component styles its shadow tree and exposes no `::part` names or slots. Host custom properties and contrast preferences control the supported palette.

| CSS property | Type | Default | Effect |
| --- | --- | --- | --- |
| `--qml-accent` | CSS color | `#155e75` | Buttons, borders and progress accent. |
| `--qml-font` | CSS font family | `system-ui,sans-serif` | Base font. |
| `--qml-text` | CSS color | `#172b30` | Base text. |
| `--qml-bg` | CSS color | `#f8faf9` | Main background. |

Set variables directly on the element, for example `<qml-player style="--qml-accent: #084c61">`. `theme="high-contrast"` and `prefers-contrast: more` set accent `#003b50`, black text and white background and give form inputs black borders; forced-colors adjusts button borders and focus outlines. Check contrast after customizing colors.

## Language and accessibility

Player label selection is English or French only. Any locale beginning with `fr`, case-insensitively, selects French; all others select English. This does not translate authored content or custom feedback. Some upload, recording and activity-notice text remains English in either locale.

| Label | English | French |
| --- | --- | --- |
| Loading | Loading… | Chargement… |
| Answer / continue | Submit answer / Continue | Envoyer la réponse / Continuer |
| Hint / retry | Show hint / Try again | Afficher un indice / Réessayez |
| Completion / score | Completed / Score | Terminé / Score |
| Input / select | Your answer / Choose an option | Votre réponse / Choisir une option |
| URL / media type / transcript | URL / Media type / Transcript | URL / Type de média / Transcription |
| Coordinates / order | X coordinate / Y coordinate / Order | Coordonnée X / Coordonnée Y / Ordre |
| Time / previous / hint | Time remaining / Previous answer / Hint | Temps restant / Réponse précédente / Indice |
| Result | Passed / Failed / Some answers are awaiting review. | Réussi / Non réussi / Certaines réponses sont en attente de correction. |
| Results / correct answer | Question results / Correct answer | Résultats par question / Bonne réponse |
| Scale ends / unanswered | Not likely / Very likely / Not answered yet | Peu probable / Très probable / Pas encore répondu |
| Outcomes | Correct / Partially correct / Incorrect / Recorded / Awaiting review / Time limit exceeded / Skipped | Correct / Partiellement correct / Incorrect / Enregistré / En attente de correction / Temps écoulé / Ignoré |
| Generic error | Unable to continue. Please try again. | Impossible de continuer. Veuillez réessayer. |

The player uses native labeled controls, a fieldset and legend, and keyboard-operable buttons, radio buttons, inputs and selects. It moves focus to the question heading on each render and to the completion heading on results. Feedback and hints use a polite live region, and progress has an accessible label. Hotspots support numeric X/Y fields as well as image clicks. Test actual questionnaire content, focus behavior, colors and screen readers in your target browser; these measures alone do not guarantee accessibility compliance.

## Standalone page

The API serves `/player/`, which reads the query string, assigns recognized values to an element, attaches a completion listener and imports the bundle. Recognized parameters are `api`, `questionnaire`, `session`, `token`, `locale`, `user-token`, `document`, `metadata` and `theme`; their meanings and precedence match the attributes above. URL-encode values, particularly JSON metadata and document URLs.

```text
https://api.example.com/player/?questionnaire=1&locale=fr&theme=high-contrast
```

On completion the page sends `window.parent.postMessage({type: 'qml-complete', results}, '*')`. A parent embedding an iframe should check both `event.origin` and `event.source` before trusting a message. The wildcard target means results are sent to whichever parent embeds the page; restrict framing at the deployment layer if results are sensitive. Avoid putting tokens and sensitive metadata in URLs: browser history, logs and referrers can expose them. Prefer programmatic embedding for credentials.

## Browser and security requirements

The bundle targets ES2020 and requires custom elements, shadow DOM, `fetch`, promises, `crypto.randomUUID` and accessible `localStorage`. UUID generation requires a secure context in browsers that enforce it. No browser-version support matrix is declared; verify supported browsers and required question types in your deployment. Microphone recording and file upload additionally require the APIs described above.

A CSP must permit the player bundle in `script-src`, API/document and upload origins in `connect-src`, question and option image origins in `img-src`, and the player's injected shadow-root style in `style-src`. The standalone page also contains an inline module script; allow it with an appropriate hash or equivalent policy. Cross-origin API requests need server CORS permission for the embedding origin and relevant headers including `content-type`, `x-session-token`, `x-qml-device` and `Idempotency-Key`; storage uploads need their own CORS configuration. Allow microphone access in browser and Permissions Policy if recording is required. Test CSP against the actual deployment rather than disabling it globally.

## Troubleshooting

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Loading fails or no start event | Invalid questionnaire, access policy, CORS or network failure | Inspect the displayed error and network response; see [sessions](/delivery/sessions). |
| Resume fails after moving browsers | Token, device identity or session policy differs | Use the original session credential and device where required. |
| No saved draft after navigation | Debounce had not fired or save failed | Allow the save to complete; drafts are not an offline queue. |
| Upload or recording fails | Offline mode, permissions, CORS, MIME or server limit | Use an online session and inspect [media configuration](/delivery/media). |
| Label language is unexpected | Only `fr` prefix selects French | Supply an intended locale and translate authored content separately. |

See the [npm package](/sdk/player), [sessions](/delivery/sessions), [media](/delivery/media), and [proctoring](/delivery/proctoring).
