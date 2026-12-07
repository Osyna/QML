# Player package

`@qml/player` distributes the `<qml-player>` browser custom element. The [player reference](/delivery/player) describes attributes, events, modes, security and framework integrations. This package registers the same component as the server-hosted player bundle; it is not the API client SDK.

## Install and use

```sh
npm install @qml/player
```

Import for its side effect in browser code. Set attributes and listeners before appending the element so the start event is not missed:

```ts
import '@qml/player';

const player = document.createElement('qml-player');
player.setAttribute('api', 'https://api.example.com');
player.setAttribute('questionnaire', '1');
player.addEventListener('qml-complete', event => {
  console.log((event as CustomEvent).detail);
});
document.body.append(player);
```

Use a published questionnaire accessible to the respondent. See [the complete player example](/delivery/player#start-a-session) and [session creation](/delivery/sessions). Registration happens only if `customElements.get('qml-player')` is absent; the first loaded definition wins. Import on the client, not during server-side rendering: evaluating the bundle needs browser globals.

```mermaid
flowchart LR
  I[Import package] --> R[Register custom element if absent]
  R --> C[Create element and set attributes]
  C --> L[Attach native event listeners]
  L --> M[Connect element and start]
```

### CDN and server-hosted bundle

The published package includes `qml-player.js` at its root. A CDN that serves npm packages as browser modules can expose a pinned version, for example:

```html
<qml-player api="https://api.example.com" questionnaire="1"></qml-player>
<script type="module" src="https://cdn.jsdelivr.net/npm/@qml/player@1.0.0/qml-player.js"></script>
```

Alternatively serve the bundle from your own QML installation at `https://api.example.com/player/qml-player.js`. Use a trusted CDN and version pin, and configure CSP and CORS for your origins. Neither route should carry a privileged API key in browser code.

## Package contents

| Entry | Type | Default | Constraints and effect |
| --- | --- | --- | --- |
| `qml-player.js` | JavaScript ES module | `main` entry | Browser bundle; import for registration rather than exported functions. |
| `index.d.ts` | TypeScript declarations | `types` entry | Exports `QmlPlayerElement` and augments `HTMLElementTagNameMap`. |
| `type` | Package metadata | `module` | The JavaScript entry is an ES module. |
| `sideEffects` | Package metadata | `true` | Bundlers should retain the registration import. |
| `files` | Package metadata | The two files above | Defines the intended published package contents. |

The repository's `npm run build:player` bundles `src/player/player.ts` using esbuild into `public/player/qml-player.js`, minified as an ES2020 browser module. The release workflow runs the build and copies that output to `packages/player/qml-player.js` before publishing. The two paths are consecutive build and packaging locations, not conflicting entry points. A local package assembled directly from the source directory must likewise have the built file copied into that directory first.

## TypeScript

The declaration exports an empty interface extending `HTMLElement` and maps the tag name in `HTMLElementTagNameMap`. With the declarations included, `document.createElement('qml-player')` is typed as `QmlPlayerElement`.

```ts
import '@qml/player';
import type { QmlPlayerElement } from '@qml/player';

const player: QmlPlayerElement = document.createElement('qml-player');
player.setAttribute('document', '/practice.json');
player.addEventListener('qml-answer', event => {
  const detail = (event as CustomEvent).detail;
  console.log(detail);
});
document.body.append(player);
```

The interface adds no typed attribute properties, control methods, JSX intrinsic elements or custom event payloads. Use DOM attributes and native event listeners; see [events and their detail shapes](/delivery/player#events). Define local application types only when they match the response and configuration your application actually receives.

## Runtime requirements

| Requirement | Type | Default | Constraints and effect |
| --- | --- | --- | --- |
| `customElements`, `HTMLElement` | Browser APIs | Required | Define and register the component; absent during typical SSR. |
| Shadow DOM, `fetch`, promises | Browser APIs | Required | Render the player and fetch documents or API data. |
| `crypto.randomUUID` | Browser API | Required | Generates operation and device IDs; secure context may be required. |
| `localStorage` | Browser API | Required | Stores the device identifier even for local document mode. |
| ES2020 modules | Browser capability | Required | Bundle is an ES module targeting ES2020. |
| Media APIs | Browser APIs | Optional | Upload and audio recording have additional API, permission and network requirements. |

See [browser and security requirements](/delivery/player#browser-and-security-requirements); no browser-version support matrix is declared.

## Versioning and release

The current package manifest declares version `1.0.0`. On a `v*` tag, the release workflow verifies that the tag version matches the player, core and TypeScript SDK package versions, copies the built player bundle into the package, and publishes it to npm with provenance. The published package version is separate from the QML document format version. Pin the version you have tested and coordinate upgrades with the server and your browser support policy.

## Common mistakes

| Symptom | Cause | Action |
| --- | --- | --- |
| Server-side import fails | Browser globals are unavailable. | Import only in client-side code. |
| Tag never upgrades | Registration module was omitted or did not load. | Keep the side-effect import and inspect network/CSP errors. |
| Different implementation handles the tag | Another bundle defined the tag first. | Load only the intended player version. |
| Local source package cannot resolve its entry | The release copy step was not performed. | Build the player and copy the output into `packages/player` before packaging locally. |
| Local assessment reveals answers | The browser receives the document and its answer keys. | Use online delivery when answer secrecy is required. |

Continue with [player delivery](/delivery/player) for resume, offline operation, accessibility and event handling.
