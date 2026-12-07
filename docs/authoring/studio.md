# Studio

Studio is the browser-based authoring interface for the question bank and questionnaires. Build its static assets with `npm run build:studio`, deploy them with the API's `public` directory, and open `http://localhost:3000/studio/` (or your API's origin and port). The API must be running and reachable. The screenshots below show a local authoring session; the API port and content depend on your deployment.

![Studio connection form](/images/studio-connect.png)

## Connect

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| API base URL | URL | empty | An accessible API origin; omit for same-origin requests | Prefixes API requests. |
| API key | password input | empty | Author role for authoring | Sent as `x-api-key`. |
| Tenant | text | `default` | Tenant the key can access | Sent as `x-tenant-id`. |

Select **Connect**. Studio loads questions, questionnaires and pools before entering the workspace; a failed request is shown in the status region. Cross-origin connections require the API's CORS configuration to allow the Studio origin.

After a successful connection, all three values, including the key, are kept in browser `sessionStorage`. **Disconnect** returns to the connection form but does not erase them. Use a trusted browser and clear the session storage or close the browser session when appropriate; do not treat a shared browser as a secure credential store. Authorization is enforced by the API, not by the interface.

```mermaid
flowchart LR
  C[Connect] --> Q[Question bank]
  Q --> E[Create or edit question]
  E --> S[Save question]
  S --> N[Questionnaires]
  N --> F[Edit settings and flow]
  F --> V[Validate and preview]
  V --> P[Save and publish]
```

## Question bank

The navigation bar switches between **Question bank** and **Questionnaires**. In the bank, enter search text, comma-separated tags or status and select **Search**. Status choices are draft, in-review, approved and retired; if filtering fails, Studio retries the unfiltered list and reports that it is showing all questions. Select an item to edit it or **New question** to start with an MCQ with two answers and one point.

![Studio question editor](/images/studio-question.png)

| Control | Effect |
| --- | --- |
| Question type | Selects a question type; the first twelve types have structured controls and the rest use JSON. |
| Points, question text | Set the score and prompt. |
| Add language, Language | Add a locale then switch between base text and translated text, answers, hints and feedback. |
| Answers | Add or remove answers and edit text; applicable types expose correct-answer checkboxes. |
| Type-specific fields | Set multiple/shuffle, Free-Text check method/pattern/flags, Numeric tolerance, blanks, matching pairs or scale range as applicable. |
| Hints and feedback | Add and remove hints with optional costs; edit correct, partial and incorrect feedback. |
| Question JSON | Edit the complete question payload for unstructured types; it must parse as JSON before saving. |
| Save question | Create or update the question through the API; see the update limitation below. |

Structured types are MCQ, Dropdown, Yes-No, Free-Text, Numeric, Fill-in-the-Blank, Matching, Ranking, Slider, Rating, NPS and Likert. The JSON editor supports Math, Matrix, Picture-Choice, Drag-and-Drop, Hotspot, Code, Media-Response, Date, Email, Demographic, File-Upload, Statement and Semantic-Differential. Changing type does not automatically rebuild the other fields: inspect and correct the resulting definition before saving.

Question save errors are displayed in the status region and, when the API returns issue paths, beside matching fields and in the issue list. Invalid JSON is caught locally. See [question bank](/authoring/question-bank) for the underlying question model.

Saving an existing question sends `PATCH /questions/:id` without `status` and `irt`: status changes go through `POST /questions/:id/status`, and IRT parameters come from `POST /question-pools/:id/calibrate`.

## Questionnaires

Select **Questionnaires**, then **New questionnaire** or an existing item. The left panel lists questionnaires and contains import controls. The main workspace has settings and flow on the left and a live preview on the right.

![Studio questionnaire editor and preview](/images/studio-questionnaire.png)

| Settings | Controls and effect |
| --- | --- |
| Name and type | Name the questionnaire; select Questionnaire, Survey, RandomQuestions or PathBased. |
| Passing | `passPercentage`, `passPoints`, `passText`, `failText`. |
| Timing and attempts | `timeLimit`, `maxAttempts`, `retakeDelay`, `maxQuestions`, `opensAt`, `closesAt`; dates are entered in local time and converted to ISO timestamps. |
| Attempt scoring | None, best, last or average. |
| Visibility | Toggle result, feedback, score, points, time limit, difficulty, category and tags. |

Studio sends questionnaire changes to server-side validation after a 400 ms debounce. Issues appear with paths beside relevant flow nodes and in the flow issue list; **Flow validation: no issues** means the most recent displayed result has no issues, not that a questionnaire was published. Save and publish remain authoritative. The preview is independently refreshed after a 400 ms debounce and loads referenced questions and pools from the API into a local document for `<qml-player>`; it is not a published session. Missing or inaccessible references can make the preview unavailable.

### Flow editor

| Node | Controls |
| --- | --- |
| question, path | Select a question; path also lets you add and remove named answer branches. |
| pool | Select a question pool and pick count. |
| adaptive | Select pool, pick, starting difficulty, model, minimum items and target standard error. |
| group | Nest nodes and set pick and shuffle. |
| if | Enter a condition and edit then/else lists. |
| set | Enter variables as JSON expressions. |
| goto | Enter a target label. |
| break, end | Add the node to the flow. |

Every node can have a label. Add nodes with the **Add node** selector in the relevant list. Use **Up**, **Down**, **Move out**, **Move into previous**, **Move to branch**, or drag nodes to reorder and nest them. Moves into a node's own descendants are excluded. Removing a node or branch changes the unsaved tree; save to persist the change.

### Save, publish and transfer

**Save questionnaire** persists the draft. **Publish** first saves, then publishes and refreshes the version list; a failed save prevents publishing. Export is enabled after the questionnaire has an ID and exports the saved server copy, not unsaved edits. Choose QML, GIFT, CSV or QTI in the left panel, then select a file to import or use **Export** on the selected questionnaire. The status reports skipped export items when the response exposes them. See [import and export](/authoring/import-export) for formats and lossiness.

### Example: create and publish

1. Connect with an author key. Choose **New question**, enter `Which color is primary?`, enter `Red` and `Green`, retain the first answer as correct, and save.
2. Open **Questionnaires**, select **New questionnaire**, and enter `Colors` as the name.
3. Under **Flow**, add a `question` node and select the question. Wait for validation and check the live preview.
4. Select **Publish**. Studio saves first; after the status says **Published**, the versions list shows the new version.

## Keyboard, accessibility and limits

Studio has no custom keyboard shortcuts. Use normal browser Tab/Shift+Tab navigation and native keyboard activation for buttons and form controls; move buttons provide an alternative to drag-and-drop. Section headings receive focus on navigation, while status and validation lists use polite live regions. The page uses native labels, buttons and inputs; the question player has its own controls.

| Limit or behavior | Effect |
| --- | --- |
| List requests | At most 500 entries per list, with no Studio pagination controls. |
| Pools | Existing pools can be selected in flow nodes; Studio has no pool-management screen. |
| Preview | Local preview depends on loaded referenced questions and pools; it does not create an attempt or replace publication validation. |
| Edits | Save before switching away or exporting; the interface has no automatic persistence of edits. |

For API configuration and CORS, see [configuration](/operations/configuration). For player behavior, see [player](/delivery/player).
