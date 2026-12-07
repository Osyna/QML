import { h, render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

type Data = Record<string, any>;
type Issue = { path: string; message: string };
const types = [
  'MCQ',
  'Dropdown',
  'Yes-No',
  'Free-Text',
  'Numeric',
  'Fill-in-the-Blank',
  'Matching',
  'Ranking',
  'Slider',
  'Rating',
  'NPS',
  'Likert',
  'Math',
  'Matrix',
  'Picture-Choice',
  'Drag-and-Drop',
  'Hotspot',
  'Code',
  'Media-Response',
  'Date',
  'Email',
  'Demographic',
  'File-Upload',
  'Statement',
  'Semantic-Differential',
];
const structured = types.slice(0, 12);
const fields = [
  'name',
  'description',
  'tags',
  'type',
  'pool',
  'version',
  'difficulty',
  'category',
  'timeLimit',
  'points',
  'passPercentage',
  'passPoints',
  'passText',
  'failText',
  'showResult',
  'showFeedback',
  'showDifficulty',
  'showCategory',
  'showTags',
  'showTimeLimit',
  'showTime',
  'showPoints',
  'showScore',
  'showPassPercentage',
  'showPassPoints',
  'status',
  'opensAt',
  'closesAt',
  'maxAttempts',
  'retakeDelay',
  'attemptScoring',
  'maxQuestions',
  'quotas',
  'proctoring',
];
const questionFields = [
  'type',
  'minChar',
  'maxChar',
  'check',
  'points',
  'autoHints',
  'difficulty',
  'category',
  'timeLimit',
  'version',
  'content',
  'status',
  'tags',
  'irt',
];
const pick = (obj: Data, keys: string[]) =>
  Object.fromEntries(keys.filter((key) => obj[key] != null).map((key) => [key, obj[key]]));
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const blankQuestion = (): Data => ({
  type: 'MCQ',
  points: 1,
  content: {
    text: '',
    answers: [
      { id: 'a', answerText: '', isCorrect: true },
      { id: 'b', answerText: '' },
    ],
  },
});
const blankSurvey = (): Data => ({ name: '', type: 'Questionnaire', pool: [] });
const freshNode = (type: string): Data => ({
  type,
  ...(type === 'path' ? { answers: {} } : {}),
  ...(type === 'group' ? { nodes: [] } : {}),
  ...(type === 'if' ? { when: '', then: [] } : {}),
  ...(type === 'set' ? { set: {} } : {}),
});

function App() {
  const [base, setBase] = useState(sessionStorage.getItem('qml-studio-base') || '');
  const [key, setKey] = useState(sessionStorage.getItem('qml-studio-key') || '');
  const [tenant, setTenant] = useState(sessionStorage.getItem('qml-studio-tenant') || 'default');
  const [connected, setConnected] = useState(false);
  const [section, setSection] = useState<'questions' | 'questionnaires'>('questions');
  const [questions, setQuestions] = useState<Data[]>([]);
  const [surveys, setSurveys] = useState<Data[]>([]);
  const [pools, setPools] = useState<Data[]>([]);
  const [question, setQuestion] = useState<Data | null>(null);
  const [survey, setSurvey] = useState<Data | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [flowIssues, setFlowIssues] = useState<Issue[]>([]);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [tags, setTags] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [locale, setLocale] = useState('');
  const [language, setLanguage] = useState('');
  const [format, setFormat] = useState('qml');
  const [versions, setVersions] = useState<Data[]>([]);
  const [preview, setPreview] = useState('');
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState('');
  const drag = useRef<{ list: Data[]; index: number; path: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  async function request(
    path: string,
    method = 'GET',
    body?: unknown,
    contentType = 'application/json',
  ): Promise<any> {
    const response = await fetch(`${base.replace(/\/$/, '')}${path}`, {
      method,
      headers: {
        'x-api-key': key,
        'x-tenant-id': tenant,
        ...(body !== undefined ? { 'content-type': contentType } : {}),
      },
      body:
        body === undefined
          ? undefined
          : contentType === 'application/json'
            ? JSON.stringify(body)
            : (body as BodyInit),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: response.statusText }));
      throw error;
    }
    return response;
  }
  async function data(path: string, method = 'GET', body?: unknown) {
    return (await request(path, method, body)).json();
  }
  function fail(error: any) {
    setIssues(Array.isArray(error.issues) ? error.issues : []);
    setStatus(
      Array.isArray(error.message) ? error.message.join(', ') : error.message || 'Request failed',
    );
  }
  async function load() {
    const [qs, ss, ps] = await Promise.all([
      data('/questions?limit=500'),
      data('/questionnaires?limit=500'),
      data('/question-pools?limit=500'),
    ]);
    setQuestions(qs);
    setSurveys(ss);
    setPools(ps);
  }
  async function connect(event: Event) {
    event.preventDefault();
    try {
      await load();
      sessionStorage.setItem('qml-studio-base', base);
      sessionStorage.setItem('qml-studio-key', key);
      sessionStorage.setItem('qml-studio-tenant', tenant);
      setConnected(true);
      setStatus('Connected');
    } catch (error) {
      fail(error);
    }
  }
  async function searchBank(event: Event) {
    event.preventDefault();
    const params = new URLSearchParams();
    if (search) params.set('q', search);
    if (tags) params.set('tags', tags);
    if (filterStatus) params.set('status', filterStatus);
    params.set('limit', '500');
    try {
      setQuestions(await data(`/questions?${params}`));
    } catch {
      try {
        setQuestions(await data('/questions?limit=500'));
        setStatus('Server does not support filters; showing all questions.');
      } catch (error) {
        fail(error);
      }
    }
  }
  const updateQuestion = (patch: Data) => setQuestion((old) => old && { ...old, ...patch });
  const updateContent = (patch: Data) =>
    setQuestion((old) => old && { ...old, content: { ...old.content, ...patch } });
  const updateSurvey = (patch: Data) => setSurvey((old) => old && { ...old, ...patch });
  const editQuestion = (q: Data) => {
    setQuestion(copy(q));
    setJsonText(JSON.stringify(pick(q, questionFields), null, 2));
    setJsonError('');
    setIssues([]);
    setLocale('');
  };
  const editSurvey = async (q: Data) => {
    setSurvey(copy(q));
    setFlowIssues([]);
    setVersions(q.id ? await data(`/questionnaires/${q.id}/versions`).catch(() => []) : []);
  };
  async function saveQuestion() {
    if (!question) return;
    try {
      let payload = pick(question, questionFields);
      if (!structured.includes(question.type)) {
        try {
          payload = JSON.parse(jsonText);
        } catch {
          setJsonError('Enter valid JSON before saving.');
          return;
        }
      }
      // Status changes go through POST /questions/:id/status and IRT parameters through
      // calibration; PATCH rejects both fields.
      if (question.id) {
        delete payload.status;
        delete payload.irt;
      }
      const saved = await data(
        question.id ? `/questions/${question.id}` : '/questions',
        question.id ? 'PATCH' : 'POST',
        payload,
      );
      editQuestion(saved);
      await load();
      setStatus('Question saved');
    } catch (error) {
      fail(error);
    }
  }
  async function saveSurvey(): Promise<Data | null> {
    if (!survey) return null;
    try {
      const saved = await data(
        survey.id ? `/questionnaires/${survey.id}` : '/questionnaires',
        survey.id ? 'PATCH' : 'POST',
        pick(survey, fields),
      );
      setSurvey(saved);
      await load();
      setStatus('Questionnaire saved');
      return saved;
    } catch (error) {
      fail(error);
      return null;
    }
  }
  async function publish() {
    const saved = await saveSurvey();
    if (!saved) return;
    try {
      await data(`/questionnaires/${saved.id}/publish`, 'POST');
      setVersions(await data(`/questionnaires/${saved.id}/versions`));
      await load();
      setStatus('Published');
    } catch (error) {
      fail(error);
    }
  }
  useEffect(() => {
    if (!survey || !connected) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const result = await data('/questionnaires/validate', 'POST', pick(survey, fields));
        if (active) setFlowIssues(result.issues || []);
      } catch (error: any) {
        if (active)
          setFlowIssues(
            error.issues || [{ path: '', message: error.message || 'Validation failed' }],
          );
      }
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [survey, connected]);
  useEffect(() => {
    if (!survey) {
      setPreview('');
      return;
    }
    let active = true;
    let url = '';
    const timer = window.setTimeout(async () => {
      try {
        const refs = new Set<number>();
        const poolRefs = new Set<number>();
        const visit = (nodes: Data[]) => {
          for (const node of nodes) {
            if (node.question) refs.add(node.question);
            if (['pool', 'adaptive'].includes(node.type) && node.pool) poolRefs.add(node.pool);
            if (node.nodes) visit(node.nodes);
            for (const branch of [node.then, node.else, ...Object.values(node.answers || {})]) {
              if (branch) visit(Array.isArray(branch) ? branch : [branch]);
            }
          }
        };
        visit(survey.pool || []);
        const loadedPools: Data[] = await Promise.all(
          [...poolRefs].map((id) => data(`/question-pools/${id}`)),
        );
        loadedPools.forEach((pool) => (pool.pool || []).forEach((id: number) => refs.add(id)));
        const loadedQuestions: Data[] = await Promise.all(
          [...refs].map((id) => data(`/questions/${id}`)),
        );
        if (!active) return;
        const doc = {
          qml: '1.0',
          questionnaire: pick(survey, fields),
          questions: loadedQuestions.map((q) => ({ ...pick(q, questionFields), key: q.id })),
          pools: loadedPools.map((p) => ({ key: p.id, name: p.name, questions: p.pool })),
        };
        url = URL.createObjectURL(new Blob([JSON.stringify(doc)], { type: 'application/json' }));
        setPreview(url);
      } catch (error: any) {
        if (active) setStatus(`Preview unavailable: ${error.message || 'could not load content'}`);
      }
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [survey, questions, pools]);
  useEffect(() => {
    if (connected) heading.current?.focus();
  }, [section, connected]);
  const errors = (path: string) =>
    issues
      .filter(
        (issue) =>
          issue.path === path ||
          issue.path.startsWith(`${path}.`) ||
          issue.path.startsWith(`${path}[`),
      )
      .map((issue) => (
        <div class="error">
          {issue.path}: {issue.message}
        </div>
      ));
  const input = (
    label: string,
    value: any,
    change: (v: string) => void,
    type: 'text' | 'url' | 'password' | 'number' | 'datetime-local' = 'text',
  ) => (
    <label>
      {label}
      {h('input', {
        type,
        value: value ?? '',
        onInput: (e: Event) => change((e.currentTarget as HTMLInputElement).value),
      } as any)}
    </label>
  );
  const select = (label: string, value: string, options: string[], change: (v: string) => void) => (
    <label>
      {label}
      <select value={value} onChange={(e) => change(e.currentTarget.value)}>
        {options.map((option) => (
          <option value={option}>{option || 'None'}</option>
        ))}
      </select>
    </label>
  );
  const editText = (value: string) =>
    locale
      ? updateContent({
          i18n: {
            ...question?.content.i18n,
            [locale]: { ...question?.content.i18n?.[locale], text: value },
          },
        })
      : updateContent({ text: value });
  const setFlow = () => setSurvey((old) => old && { ...old, pool: [...old.pool] });
  function move(list: Data[], index: number, direction: number) {
    const target = index + direction;
    if (target < 0 || target >= list.length) return;
    [list[index], list[target]] = [list[target], list[index]];
    setFlow();
  }
  function destinations(nodes: Data[], path = 'pool'): { path: string; nodes: Data[] }[] {
    const result = [{ path, nodes }];
    nodes.forEach((node, index) => {
      const base = `${path}[${index}]`;
      if (Array.isArray(node.nodes)) result.push(...destinations(node.nodes, `${base}.nodes`));
      for (const branch of ['then', 'else']) {
        if (Array.isArray(node[branch]))
          result.push(...destinations(node[branch], `${base}.${branch}`));
      }
      for (const [key, branch] of Object.entries(node.answers || {})) {
        if (Array.isArray(branch)) result.push(...destinations(branch, `${base}.answers.${key}`));
      }
    });
    return result;
  }
  function tree(list: Data[], path: string, parent?: { list: Data[]; index: number }): any {
    return (
      <div
        class="flow"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (
            !drag.current ||
            drag.current.list === list ||
            path.startsWith(`${drag.current.path}.`)
          )
            return;
          const [node] = drag.current.list.splice(drag.current.index, 1);
          list.push(node);
          drag.current = null;
          setFlow();
        }}
      >
        {list.map((node, index) => {
          const nodePath = `${path}[${index}]`;
          const set = (patch: Data) => {
            Object.assign(node, patch);
            setFlow();
          };
          const nested = (value: any) => (Array.isArray(value) ? value : value ? [value] : []);
          return (
            <div
              class="node"
              draggable
              onDragStart={(e) => {
                e.stopPropagation();
                drag.current = { list, index, path: nodePath };
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!drag.current || path.startsWith(`${drag.current.path}.`)) return;
                const source = drag.current;
                const [item] = source.list.splice(source.index, 1);
                list.splice(
                  source.list === list && source.index < index ? index - 1 : index,
                  0,
                  item,
                );
                drag.current = null;
                setFlow();
              }}
            >
              <div class="row">
                <h3>{node.type}</h3>
                <button
                  type="button"
                  onClick={() => move(list, index, -1)}
                  aria-label={`Move ${node.type} up`}
                >
                  Up
                </button>
                <button
                  type="button"
                  onClick={() => move(list, index, 1)}
                  aria-label={`Move ${node.type} down`}
                >
                  Down
                </button>
                {parent && (
                  <button
                    type="button"
                    onClick={() => {
                      parent.list.splice(parent.index + 1, 0, list.splice(index, 1)[0]);
                      setFlow();
                    }}
                  >
                    Move out
                  </button>
                )}
                {index > 0 && ['group', 'if', 'path'].includes(list[index - 1].type) && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = list[index - 1];
                      const child =
                        target.type === 'group'
                          ? (target.nodes ||= [])
                          : target.type === 'if'
                            ? (target.then = nested(target.then))
                            : (target.answers.default = nested(target.answers.default));
                      child.push(list.splice(index, 1)[0]);
                      setFlow();
                    }}
                  >
                    Move into previous
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    list.splice(index, 1);
                    setFlow();
                  }}
                >
                  Remove
                </button>
              </div>
              <label>
                Move to branch
                <select
                  value=""
                  onChange={(e) => {
                    const target = destinations(survey?.pool || []).find(
                      (item) => item.path === e.currentTarget.value,
                    );
                    if (target && target.nodes !== list) {
                      target.nodes.push(list.splice(index, 1)[0]);
                      setFlow();
                    }
                  }}
                >
                  <option value="">Choose destination</option>
                  {destinations(survey?.pool || [])
                    .filter((item) => item.nodes !== list && !item.path.startsWith(`${nodePath}.`))
                    .map((item) => (
                      <option value={item.path}>{item.path}</option>
                    ))}
                </select>
              </label>
              {input('Label', node.label, (v) => set({ label: v || undefined }))}
              {['question', 'path'].includes(node.type) && (
                <label>
                  Question
                  <select
                    value={node.question ?? ''}
                    onChange={(e) => set({ question: Number(e.currentTarget.value) || undefined })}
                  >
                    <option value="">Choose a question</option>
                    {questions.map((q) => (
                      <option value={q.id}>{q.content?.text || `Question ${q.id}`}</option>
                    ))}
                  </select>
                </label>
              )}
              {['pool', 'adaptive'].includes(node.type) && (
                <>
                  <label>
                    Question pool
                    <select
                      value={node.pool ?? ''}
                      onChange={(e) => set({ pool: Number(e.currentTarget.value) || undefined })}
                    >
                      <option value="">Choose a pool</option>
                      {pools.map((p) => (
                        <option value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </label>
                  {input(
                    'Pick',
                    node.pick,
                    (v) => set({ pick: v ? Number(v) : undefined }),
                    'number',
                  )}
                </>
              )}
              {node.type === 'adaptive' && (
                <>
                  {select(
                    'Starting difficulty',
                    node.start || '',
                    ['', 'very-easy', 'easy', 'medium', 'hard', 'very-hard'],
                    (v) => set({ start: v || undefined }),
                  )}
                  {select('Model', node.model || 'levels', ['levels', 'irt'], (v) =>
                    set({ model: v }),
                  )}
                  {input(
                    'Minimum items',
                    node.minItems,
                    (v) => set({ minItems: v ? Number(v) : undefined }),
                    'number',
                  )}
                  {input(
                    'Target standard error',
                    node.targetSe,
                    (v) => set({ targetSe: v ? Number(v) : undefined }),
                    'number',
                  )}
                </>
              )}
              {node.type === 'goto' &&
                input('Go to label', node.gotoLabel, (v) => set({ gotoLabel: v }))}
              {node.type === 'group' && (
                <>
                  {input(
                    'Pick',
                    node.pick,
                    (v) => set({ pick: v ? Number(v) : undefined }),
                    'number',
                  )}
                  <label class="check">
                    <input
                      type="checkbox"
                      checked={!!node.shuffle}
                      onChange={(e) => set({ shuffle: e.currentTarget.checked })}
                    />
                    Shuffle
                  </label>
                  {tree((node.nodes ||= []), `${nodePath}.nodes`, { list, index })}
                </>
              )}
              {node.type === 'set' && (
                <JsonField
                  label="Variables as JSON"
                  value={node.set || {}}
                  onValue={(v) => set({ set: v })}
                />
              )}
              {node.type === 'if' && (
                <>
                  {input('Condition', node.when, (v) => set({ when: v }))}
                  <h4>Then</h4>
                  {tree((node.then = nested(node.then)), `${nodePath}.then`, { list, index })}
                  <h4>Else</h4>
                  {tree((node.else = nested(node.else)), `${nodePath}.else`, { list, index })}
                </>
              )}
              {node.type === 'path' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const name = window.prompt('Branch answer key');
                      if (name && !(name in node.answers)) {
                        node.answers[name] = [];
                        setFlow();
                      }
                    }}
                  >
                    Add branch
                  </button>
                  {Object.keys(node.answers || {}).map((branch) => (
                    <section>
                      <div class="row">
                        <h4>Branch: {branch}</h4>
                        <button
                          type="button"
                          onClick={() => {
                            delete node.answers[branch];
                            setFlow();
                          }}
                        >
                          Remove branch
                        </button>
                      </div>
                      {tree(
                        (node.answers[branch] = nested(node.answers[branch])),
                        `${nodePath}.answers.${branch}`,
                        { list, index },
                      )}
                    </section>
                  ))}
                </>
              )}
              {flowIssues
                .filter((i) => i.path === nodePath || i.path.startsWith(`${nodePath}.`))
                .map((i) => (
                  <p class="error">
                    {i.path}: {i.message}
                  </p>
                ))}
            </div>
          );
        })}
        <label>
          Add node
          <select
            value=""
            onChange={(e) => {
              if (e.currentTarget.value) {
                list.push(freshNode(e.currentTarget.value));
                setFlow();
              }
            }}
          >
            <option value="">Choose node type</option>
            {[
              'question',
              'path',
              'break',
              'end',
              'goto',
              'pool',
              'group',
              'set',
              'if',
              'adaptive',
            ].map((type) => (
              <option value={type}>{type}</option>
            ))}
          </select>
        </label>
      </div>
    );
  }
  async function transfer(file: File) {
    try {
      const content = format === 'qti' ? await file.arrayBuffer() : await file.text();
      const body = format === 'qml' ? JSON.parse(content as string) : content;
      await request(
        `/questionnaires/import?format=${format}`,
        'POST',
        body,
        (
          {
            qml: 'application/json',
            gift: 'text/plain',
            csv: 'text/csv',
            qti: 'application/zip',
          } as Data
        )[format],
      );
      await load();
      setStatus('Imported');
    } catch (error) {
      fail(error);
    }
  }
  async function exportFile() {
    if (!survey?.id) return;
    try {
      const response = await request(`/questionnaires/${survey.id}/export?format=${format}`);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `questionnaire-${survey.id}.${format === 'qti' ? 'zip' : format}`;
      link.click();
      URL.revokeObjectURL(url);
      const skipped = response.headers.get('x-qml-skipped');
      setStatus(skipped ? `Exported; skipped: ${skipped}` : 'Exported');
    } catch (error) {
      fail(error);
    }
  }
  return (
    <>
      <header>
        <strong>QML Studio</strong>
        {connected && (
          <>
            <nav class="row" aria-label="Studio sections">
              <button onClick={() => setSection('questions')}>Question bank</button>
              <button onClick={() => setSection('questionnaires')}>Questionnaires</button>
            </nav>
            <span>Tenant: {tenant}</span>
            <button onClick={() => setConnected(false)}>Disconnect</button>
          </>
        )}
      </header>
      <main>
        <p class="status" role="status" aria-live="polite">
          {status}
        </p>
        {!connected ? (
          <section class="panel" style={{ maxWidth: '36rem' }}>
            <h1>Connect to QML</h1>
            <p>Use an author API key to manage your question bank and questionnaires.</p>
            <form onSubmit={connect}>
              {input('API base URL', base, setBase, 'url')}
              {input('API key', key, setKey, 'password')}
              {input('Tenant', tenant, setTenant)}
              <button class="primary" type="submit">
                Connect
              </button>
            </form>
          </section>
        ) : section === 'questions' ? (
          <>
            <h1 ref={heading} tabIndex={-1}>
              Question bank
            </h1>
            <div class="columns">
              <aside class="panel">
                <form onSubmit={searchBank}>
                  {input('Search', search, setSearch)}
                  {input('Tags', tags, setTags)}
                  {select(
                    'Status',
                    filterStatus,
                    ['', 'draft', 'in-review', 'approved', 'retired'],
                    setFilterStatus,
                  )}
                  <button>Search</button>
                </form>
                <p>
                  <button class="primary" onClick={() => editQuestion(blankQuestion())}>
                    New question
                  </button>
                </p>
                <ul class="list">
                  {questions.map((q) => (
                    <li>
                      <button onClick={() => editQuestion(q)}>
                        {q.content?.text || `Question ${q.id}`} <small>({q.type})</small>
                      </button>
                    </li>
                  ))}
                </ul>
              </aside>
              <section class="panel">
                {question ? (
                  <>
                    <h2>{question.id ? 'Edit question' : 'New question'}</h2>
                    {select('Question type', question.type, types, (v) => {
                      const next = { ...question, type: v };
                      setQuestion(next);
                      setJsonText(JSON.stringify(pick(next, questionFields), null, 2));
                    })}
                    {structured.includes(question.type) ? (
                      <>
                        {input(
                          'Points',
                          question.points,
                          (v) => updateQuestion({ points: Number(v) }),
                          'number',
                        )}
                        {select(
                          'Language',
                          locale,
                          ['', ...Object.keys(question.content.i18n || {})],
                          setLocale,
                        )}
                        <div class="row">
                          {input('Add language', language, setLanguage)}
                          <button
                            onClick={() => {
                              if (language) {
                                updateContent({
                                  i18n: { ...question.content.i18n, [language]: {} },
                                });
                                setLocale(language);
                                setLanguage('');
                              }
                            }}
                          >
                            Add language
                          </button>
                        </div>
                        <label>
                          Question text
                          <textarea
                            value={
                              locale
                                ? question.content.i18n?.[locale]?.text || ''
                                : question.content.text || ''
                            }
                            onInput={(e) => editText(e.currentTarget.value)}
                          />
                        </label>
                        {errors('content.text')}
                        {[
                          'MCQ',
                          'Dropdown',
                          'Yes-No',
                          'Ranking',
                          'Likert',
                          'Free-Text',
                          'Numeric',
                          'Slider',
                          'Rating',
                          'NPS',
                        ].includes(question.type) && (
                          <>
                            <h3>Answers</h3>
                            {(question.content.answers || []).map((answer: Data, index: number) => (
                              <div class="row">
                                {input(
                                  `Answer ${index + 1}`,
                                  locale
                                    ? question.content.i18n?.[locale]?.answers?.[index]
                                        ?.answerText || ''
                                    : answer.answerText,
                                  (v) => {
                                    if (locale) {
                                      const translations = copy(
                                        question.content.i18n?.[locale]?.answers || [],
                                      );
                                      translations[index] = {
                                        ...translations[index],
                                        answerText: v,
                                      };
                                      updateContent({
                                        i18n: {
                                          ...question.content.i18n,
                                          [locale]: {
                                            ...question.content.i18n?.[locale],
                                            answers: translations,
                                          },
                                        },
                                      });
                                    } else {
                                      const answers = copy(question.content.answers);
                                      answers[index].answerText = v;
                                      updateContent({ answers });
                                    }
                                  },
                                )}
                                {['MCQ', 'Dropdown', 'Yes-No', 'Likert'].includes(
                                  question.type,
                                ) && (
                                  <label class="check">
                                    <input
                                      type="checkbox"
                                      checked={!!answer.isCorrect}
                                      onChange={(e) => {
                                        const answers = copy(question.content.answers);
                                        answers[index].isCorrect = e.currentTarget.checked;
                                        updateContent({ answers });
                                      }}
                                    />
                                    Correct
                                  </label>
                                )}
                                <button
                                  onClick={() =>
                                    updateContent({
                                      answers: question.content.answers.filter(
                                        (_: Data, i: number) => i !== index,
                                      ),
                                    })
                                  }
                                >
                                  Remove answer
                                </button>
                              </div>
                            ))}
                            <button
                              onClick={() =>
                                updateContent({
                                  answers: [
                                    ...(question.content.answers || []),
                                    { id: crypto.randomUUID(), answerText: '' },
                                  ],
                                })
                              }
                            >
                              Add answer
                            </button>
                            {errors('content.answers')}
                          </>
                        )}
                        {question.type === 'Free-Text' &&
                          select(
                            'Check method',
                            question.check?.method || 'Exact',
                            ['Exact', 'Keywords', 'Regex', 'Similarity', 'AI', 'Manual'],
                            (v) => updateQuestion({ check: { ...question.check, method: v } }),
                          )}
                        <QuestionFields
                          question={question}
                          updateContent={updateContent}
                          updateQuestion={updateQuestion}
                          input={input}
                        />
                        <TextExtras
                          content={question.content}
                          locale={locale}
                          updateContent={updateContent}
                        />
                        {errors('content')}
                        {errors('check')}
                      </>
                    ) : (
                      <>
                        <label>
                          Question JSON
                          <textarea
                            rows={20}
                            value={jsonText}
                            onInput={(e) => {
                              setJsonText(e.currentTarget.value);
                              setJsonError('');
                            }}
                          />
                        </label>
                        <p class="error">{jsonError}</p>
                      </>
                    )}
                    <div aria-live="polite">
                      {issues.map((i) => (
                        <p class="error">
                          {i.path}: {i.message}
                        </p>
                      ))}
                    </div>
                    <button class="primary" onClick={saveQuestion}>
                      Save question
                    </button>
                  </>
                ) : (
                  <p>Select a question or create one.</p>
                )}
              </section>
            </div>
          </>
        ) : (
          <>
            <h1 ref={heading} tabIndex={-1}>
              Questionnaires
            </h1>
            <div class="columns">
              <aside class="panel">
                <button class="primary" onClick={() => void editSurvey(blankSurvey())}>
                  New questionnaire
                </button>
                <ul class="list">
                  {surveys.map((q) => (
                    <li>
                      <button onClick={() => void editSurvey(q)}>{q.name}</button>
                    </li>
                  ))}
                </ul>
                <h2>Import</h2>
                {select('Format', format, ['qml', 'gift', 'csv', 'qti'], setFormat)}
                <label>
                  Choose file
                  <input
                    type="file"
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      if (file) void transfer(file);
                    }}
                  />
                </label>
              </aside>
              <section>
                {survey ? (
                  <div class="workspace">
                    <div class="panel">
                      <h2>Settings</h2>
                      {input('Name', survey.name, (v) => updateSurvey({ name: v }))}
                      {select(
                        'Type',
                        survey.type,
                        ['Questionnaire', 'Survey', 'RandomQuestions', 'PathBased'],
                        (v) => updateSurvey({ type: v }),
                      )}
                      {[
                        'passPercentage',
                        'passPoints',
                        'timeLimit',
                        'maxAttempts',
                        'retakeDelay',
                        'maxQuestions',
                      ].map((name) =>
                        input(
                          name,
                          survey[name],
                          (v) => updateSurvey({ [name]: v ? Number(v) : undefined }),
                          'number',
                        ),
                      )}
                      {['passText', 'failText'].map((name) =>
                        input(name, survey[name], (v) => updateSurvey({ [name]: v })),
                      )}
                      {['opensAt', 'closesAt'].map((name) =>
                        input(
                          name,
                          survey[name]?.slice(0, 16),
                          (v) =>
                            updateSurvey({ [name]: v ? new Date(v).toISOString() : undefined }),
                          'datetime-local',
                        ),
                      )}
                      {select(
                        'Attempt scoring',
                        survey.attemptScoring || '',
                        ['', 'best', 'last', 'average'],
                        (v) => updateSurvey({ attemptScoring: v || undefined }),
                      )}
                      {[
                        'showResult',
                        'showFeedback',
                        'showScore',
                        'showPoints',
                        'showTimeLimit',
                        'showDifficulty',
                        'showCategory',
                        'showTags',
                      ].map((name) => (
                        <label class="check">
                          <input
                            type="checkbox"
                            checked={
                              survey[name] ??
                              [
                                'showResult',
                                'showFeedback',
                                'showScore',
                                'showPoints',
                                'showTimeLimit',
                              ].includes(name)
                            }
                            onChange={(e) => updateSurvey({ [name]: e.currentTarget.checked })}
                          />
                          {name}
                        </label>
                      ))}
                      <h2>Flow</h2>
                      <p class="muted">
                        Drag nodes, or use the move buttons to reorder and change branches.
                      </p>
                      {tree((survey.pool ||= []), 'pool')}
                      <div aria-live="polite">
                        {flowIssues.length ? (
                          flowIssues.map((i) => (
                            <p class="error">
                              {i.path}: {i.message}
                            </p>
                          ))
                        ) : (
                          <p>Flow validation: no issues</p>
                        )}
                      </div>
                      <div class="row">
                        <button class="primary" onClick={() => void saveSurvey()}>
                          Save questionnaire
                        </button>
                        <button onClick={() => void publish()}>Publish</button>
                        <button disabled={!survey.id} onClick={() => void exportFile()}>
                          Export {format}
                        </button>
                      </div>
                      <h3>Versions</h3>
                      {versions.length ? (
                        <ul>
                          {versions.map((v) => (
                            <li>Version {v.version}</li>
                          ))}
                        </ul>
                      ) : (
                        <p>No published versions.</p>
                      )}
                    </div>
                    <aside class="panel">
                      <h2>Live preview</h2>
                      {preview && h('qml-player', { key: preview, document: preview })}
                    </aside>
                  </div>
                ) : (
                  <div class="panel">
                    <p>Select a questionnaire or create one.</p>
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </main>
    </>
  );
}

function TextExtras({
  content,
  locale,
  updateContent,
}: {
  content: Data;
  locale: string;
  updateContent: (value: Data) => void;
}) {
  const translated = locale ? content.i18n?.[locale] || {} : content;
  const update = (patch: Data) =>
    updateContent(
      locale ? { i18n: { ...content.i18n, [locale]: { ...translated, ...patch } } } : patch,
    );
  const hints: Data[] = translated.hints || [];
  return (
    <>
      <h3>Hints</h3>
      {hints.map((hint, index) => (
        <div class="row">
          <label>
            Hint {index + 1}
            <input
              value={hint.hintText || ''}
              onInput={(e) => {
                const next = copy(hints);
                next[index].hintText = e.currentTarget.value;
                update({ hints: next });
              }}
            />
          </label>
          <label>
            Cost
            <input
              type="number"
              min="0"
              value={hint.cost ?? ''}
              onInput={(e) => {
                const next = copy(hints);
                next[index].cost =
                  e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value);
                update({ hints: next });
              }}
            />
          </label>
          <button onClick={() => update({ hints: hints.filter((_, i) => i !== index) })}>
            Remove hint
          </button>
        </div>
      ))}
      <button onClick={() => update({ hints: [...hints, { hintText: '' }] })}>Add hint</button>
      <h3>Feedback</h3>
      {['correct', 'partial', 'incorrect'].map((name) => (
        <label>
          {name}
          <textarea
            value={translated.feedback?.[name] || ''}
            onInput={(e) =>
              update({ feedback: { ...translated.feedback, [name]: e.currentTarget.value } })
            }
          />
        </label>
      ))}
    </>
  );
}

function QuestionFields({
  question,
  updateContent,
  updateQuestion,
  input,
}: {
  question: Data;
  updateContent: (value: Data) => void;
  updateQuestion: (value: Data) => void;
  input: (
    label: string,
    value: any,
    change: (value: string) => void,
    type?: 'text' | 'url' | 'password' | 'number' | 'datetime-local',
  ) => any;
}) {
  const content = question.content;
  const list = (name: string, index: number, patch: unknown) => {
    const values = copy(content[name] || []);
    values[index] = patch;
    updateContent({ [name]: values });
  };
  return (
    <>
      {['MCQ', 'Dropdown', 'Likert'].includes(question.type) && (
        <div class="row">
          {['multiple', 'shuffle'].map((name) => (
            <label class="check">
              <input
                type="checkbox"
                checked={!!content[name]}
                onChange={(e) => updateContent({ [name]: e.currentTarget.checked })}
              />
              {name}
            </label>
          ))}
        </div>
      )}
      {question.type === 'Free-Text' && (
        <>
          {input('Pattern', question.check?.pattern, (v) =>
            updateQuestion({ check: { ...question.check, pattern: v } }),
          )}
          {input('Flags', question.check?.flags, (v) =>
            updateQuestion({ check: { ...question.check, flags: v } }),
          )}
        </>
      )}
      {question.type === 'Numeric' &&
        input(
          'Tolerance',
          question.check?.tolerance,
          (v) =>
            updateQuestion({ check: { ...question.check, tolerance: v ? Number(v) : undefined } }),
          'number',
        )}
      {question.type === 'Fill-in-the-Blank' && (
        <>
          <h3>Blanks</h3>
          {(content.blanks || []).map((blank: string[], index: number) => (
            <div class="row">
              {input(
                `Blank ${index + 1} accepted answers (comma separated)`,
                blank.join(', '),
                (v) =>
                  list(
                    'blanks',
                    index,
                    v.split(',').map((part) => part.trim()),
                  ),
              )}
              <button
                onClick={() =>
                  updateContent({
                    blanks: content.blanks.filter((_: unknown, i: number) => i !== index),
                  })
                }
              >
                Remove blank
              </button>
            </div>
          ))}
          <button onClick={() => updateContent({ blanks: [...(content.blanks || []), ['']] })}>
            Add blank
          </button>
        </>
      )}
      {question.type === 'Matching' && (
        <>
          <h3>Pairs</h3>
          {(content.pairs || []).map((pair: Data, index: number) => (
            <div class="row">
              {input(`Left ${index + 1}`, pair.left, (v) =>
                list('pairs', index, { ...pair, left: v }),
              )}
              {input(`Right ${index + 1}`, pair.right, (v) =>
                list('pairs', index, { ...pair, right: v }),
              )}
              <button
                onClick={() =>
                  updateContent({
                    pairs: content.pairs.filter((_: unknown, i: number) => i !== index),
                  })
                }
              >
                Remove pair
              </button>
            </div>
          ))}
          <button
            onClick={() =>
              updateContent({ pairs: [...(content.pairs || []), { left: '', right: '' }] })
            }
          >
            Add pair
          </button>
        </>
      )}
      {['Slider', 'Rating', 'NPS'].includes(question.type) && (
        <>
          <h3>Range</h3>
          {['min', 'max', 'step'].map((name) =>
            input(
              name,
              content.range?.[name],
              (v) =>
                updateContent({ range: { ...content.range, [name]: v ? Number(v) : undefined } }),
              'number',
            ),
          )}
        </>
      )}
    </>
  );
}

function JsonField({
  label,
  value,
  onValue,
}: {
  label: string;
  value: unknown;
  onValue: (value: any) => void;
}) {
  const [text, setText] = useState(JSON.stringify(value, null, 2));
  const [error, setError] = useState('');
  useEffect(() => {
    if (!error) setText(JSON.stringify(value, null, 2));
  }, [JSON.stringify(value)]);
  return (
    <label>
      {label}
      <textarea
        value={text}
        onInput={(e) => {
          const next = e.currentTarget.value;
          setText(next);
          try {
            const parsed = JSON.parse(next);
            setError('');
            onValue(parsed);
          } catch {
            setError('Enter valid JSON');
          }
        }}
      />
      {error && <span class="error">{error}</span>}
    </label>
  );
}

render(<App />, document.getElementById('app')!);
