import {
  QmlEngine,
  prepareDocument,
  createSession,
  currentQuestion,
  answer,
  revealHint,
  passed,
} from '../core';
import type { QmlDocument, SessionState, QuestionDefinition, QuestionRef } from '../core';

type View = {
  id: number;
  token?: string;
  status: string;
  step: number;
  attempt: number;
  expiresAt?: string;
  progress?: { answered: number; total?: number };
  question?: any;
  draft?: { userAnswer: any };
  proctoring?: { recordEvents?: boolean };
};
const strings = {
  en: {
    loading: 'Loading…',
    answer: 'Submit answer',
    next: 'Continue',
    hint: 'Show hint',
    retry: 'Try again',
    done: 'Completed',
    score: 'Score',
    input: 'Your answer',
    select: 'Choose an option',
    url: 'URL',
    mime: 'Media type',
    transcript: 'Transcript',
    x: 'X coordinate',
    y: 'Y coordinate',
    rank: 'Order',
    time: 'Time remaining',
    previous: 'Previous answer',
    hintLabel: 'Hint',
    passed: 'Passed',
    failed: 'Failed',
    pending: 'Some answers are awaiting review.',
    results: 'Question results',
    correctAnswer: 'Correct answer',
    notLikely: 'Not likely',
    veryLikely: 'Very likely',
    unanswered: 'Not answered yet',
    outcomes: {
      correct: 'Correct',
      partial: 'Partially correct',
      incorrect: 'Incorrect',
      recorded: 'Recorded',
      pending: 'Awaiting review',
      timeout: 'Time limit exceeded',
      skipped: 'Skipped',
    },
    error: 'Unable to continue. Please try again.',
  },
  fr: {
    loading: 'Chargement…',
    answer: 'Envoyer la réponse',
    next: 'Continuer',
    hint: 'Afficher un indice',
    retry: 'Réessayez',
    done: 'Terminé',
    score: 'Score',
    input: 'Votre réponse',
    select: 'Choisir une option',
    url: 'URL',
    mime: 'Type de média',
    transcript: 'Transcription',
    x: 'Coordonnée X',
    y: 'Coordonnée Y',
    rank: 'Ordre',
    time: 'Temps restant',
    previous: 'Réponse précédente',
    hintLabel: 'Indice',
    passed: 'Réussi',
    failed: 'Non réussi',
    pending: 'Certaines réponses sont en attente de correction.',
    results: 'Résultats par question',
    correctAnswer: 'Bonne réponse',
    notLikely: 'Peu probable',
    veryLikely: 'Très probable',
    unanswered: 'Pas encore répondu',
    outcomes: {
      correct: 'Correct',
      partial: 'Partiellement correct',
      incorrect: 'Incorrect',
      recorded: 'Enregistré',
      pending: 'En attente de correction',
      timeout: 'Temps écoulé',
      skipped: 'Ignoré',
    },
    error: 'Impossible de continuer. Veuillez réessayer.',
  },
};
const defaultFeedback: Record<string, string> = {
  correct: 'Correct answer',
  partial: 'Partially correct',
  incorrect: 'Wrong answer',
  recorded: 'Sent',
  pending: 'Awaiting review',
  timeout: 'Time limit exceeded',
  skipped: 'Skipped',
};

class QmlPlayer extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private view?: View;
  private token = '';
  private engine = new QmlEngine();
  private questions = new Map<string, any>();
  private offline?: {
    doc: QmlDocument;
    state: SessionState;
    question: (ref: QuestionRef) => QuestionDefinition;
  };
  private draftTimer?: number;
  private timer?: number;
  private saving: Promise<unknown> = Promise.resolve();
  private startKey = crypto.randomUUID();
  private busy = false;
  private events: { type: string; at: string; detail?: string }[] = [];
  private eventTimer?: number;
  private recording = false;
  private flushing: Promise<void> = Promise.resolve();
  private device = (() => {
    const key = 'qml-device';
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const id = crypto.randomUUID();
    localStorage.setItem(key, id);
    return id;
  })();
  private recordEvent = (event: Event) => {
    if (!this.recording) return;
    const type =
      event.type === 'visibilitychange'
        ? document.hidden
          ? 'visibility-hidden'
          : 'visibility-visible'
        : event.type === 'fullscreenchange'
          ? document.fullscreenElement
            ? ''
            : 'fullscreen-exit'
          : event.type;
    if (type) this.events.push({ type, at: new Date().toISOString() });
    if (this.events.length >= 100) void this.flushEvents();
  };
  private flushEvents(): Promise<void> {
    this.flushing = this.flushing.then(async () => {
      while (this.events.length && this.view) {
        const batch = this.events.splice(0, 100);
        try {
          await this.request(`/sessions/${this.view.id}/events`, 'POST', { events: batch });
        } catch {
          this.events.unshift(...batch);
          break;
        }
      }
    });
    return this.flushing;
  }
  private startRecording() {
    if (!this.view?.proctoring?.recordEvents || this.offline) return;
    this.recording = true;
    for (const type of ['blur', 'focus', 'resize']) window.addEventListener(type, this.recordEvent);
    for (const type of ['visibilitychange', 'paste', 'copy', 'fullscreenchange'])
      document.addEventListener(type, this.recordEvent);
    this.eventTimer = window.setInterval(() => void this.flushEvents(), 5000);
  }
  private stopRecording() {
    this.recording = false;
    clearInterval(this.eventTimer);
    for (const type of ['blur', 'focus', 'resize'])
      window.removeEventListener(type, this.recordEvent);
    for (const type of ['visibilitychange', 'paste', 'copy', 'fullscreenchange'])
      document.removeEventListener(type, this.recordEvent);
  }
  private async upload(
    file: File,
    progress: HTMLProgressElement,
    questionId?: number,
  ): Promise<any> {
    if (!this.view || this.offline) throw new Error('Uploads require an online session.');
    const target = await this.request('/media/uploads', 'POST', {
      sessionId: this.view.id,
      questionId,
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
    });
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(target.method, target.uploadUrl);
      for (const [name, value] of Object.entries(target.headers as Record<string, string>))
        xhr.setRequestHeader(name, value);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) progress.value = event.loaded / event.total;
      };
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(new Error('Upload failed. Please try again.'));
      xhr.onerror = () => reject(new Error('Upload failed. Please try again.'));
      xhr.send(file);
    });
    await this.request(`/media/${encodeURIComponent(target.id)}/complete`, 'POST', {});
    return { url: target.url, name: file.name, size: file.size, type: file.type };
  }
  private get t() {
    return strings[this.getAttribute('locale')?.toLowerCase().startsWith('fr') ? 'fr' : 'en'];
  }
  private get api() {
    return (this.getAttribute('api') || '').replace(/\/$/, '');
  }
  private outcome(grade: any): string {
    return this.t.outcomes[grade?.outcome as keyof typeof this.t.outcomes] ?? grade?.outcome ?? '';
  }
  private customFeedback(grade: any): string {
    return grade?.feedback && grade.feedback !== defaultFeedback[grade.outcome]
      ? grade.feedback
      : '';
  }
  private formatAnswer(value: unknown, question: any): string {
    if (Array.isArray(value))
      return value.map((item) => this.formatAnswer(item, question)).join(', ');
    if (value && typeof value === 'object')
      return Object.entries(value)
        .map(([key, item]) => `${key} → ${this.formatAnswer(item, question)}`)
        .join(', ');
    const option = [...(question?.options ?? []), ...(question?.items ?? [])].find(
      (item: any) => String(item.id) === String(value),
    );
    return option?.text ?? String(value ?? '');
  }
  connectedCallback() {
    void this.start();
  }
  disconnectedCallback() {
    clearTimeout(this.draftTimer);
    clearInterval(this.timer);
    this.stopRecording();
    void this.flushEvents();
  }
  private emit(name: string, detail: unknown) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }
  private async request(path: string, method = 'GET', body?: unknown, key?: string): Promise<any> {
    const headers: Record<string, string> = {};
    if (path.startsWith('/sessions')) headers['x-qml-device'] = this.device;
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.token) headers['x-session-token'] = this.token;
    if (key) headers['Idempotency-Key'] = key;
    const res = await fetch(this.api + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = res.status === 204 ? {} : await res.json();
    if (!res.ok) throw new Error(data.message || this.t.error);
    return data;
  }
  private async start() {
    this.shell(this.t.loading);
    try {
      const documentUrl = this.getAttribute('document');
      if (documentUrl) {
        const response = await fetch(documentUrl);
        if (!response.ok) throw new Error(this.t.error);
        const doc: QmlDocument = await response.json();
        const prepared = prepareDocument(doc);
        this.offline = {
          doc,
          ...prepared,
          state: createSession(prepared.program, {
            timeLimit: doc.questionnaire.timeLimit as number | undefined,
          }),
        };
        this.view = this.localView();
      } else if (this.hasAttribute('session')) {
        this.token = this.getAttribute('token') || '';
        this.view = await this.request(
          `/sessions/${encodeURIComponent(this.getAttribute('session')!)}`,
        );
      } else {
        let metadata: Record<string, unknown> | undefined;
        try {
          const parsed = JSON.parse(this.getAttribute('metadata') || 'null');
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) metadata = parsed;
        } catch {
          /* Invalid metadata is ignored. */
        }
        this.view = await this.request(
          '/sessions',
          'POST',
          {
            questionnaireId: Number(this.getAttribute('questionnaire')),
            userToken: this.getAttribute('user-token') || undefined,
            locale: this.getAttribute('locale') || undefined,
            metadata,
          },
          this.startKey,
        );
        this.token = this.view?.token || '';
      }
      this.startRecording();
      this.emit('qml-start', { ...this.view, token: this.token || undefined });
      await this.show();
    } catch (error) {
      this.shell((error as Error).message || this.t.error);
    }
  }
  private localView(): View {
    const { state, question } = this.offline!;
    const ref = currentQuestion(state);
    const linear = state.program.code.every((i) => i.op === 'ask' && !i.branches);
    return {
      id: 0,
      status: state.status,
      step: state.steps.length,
      attempt: state.attempts,
      expiresAt: state.expiresAt,
      progress: {
        answered: state.steps.length,
        total: linear ? state.program.code.length : undefined,
      },
      question:
        ref === undefined
          ? undefined
          : this.engine.present(question(ref), {
              seed: state.steps.length,
              revealedHints: state.hints,
            }),
    };
  }
  private element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    return el;
  }
  private shell(message?: string) {
    clearInterval(this.timer);
    this.root.replaceChildren();
    const style = this.element('style');
    style.textContent = `:host{--qml-accent:#155e75;--qml-font:system-ui,sans-serif;--qml-text:#172b30;--qml-bg:#f8faf9;display:block;font:16px/1.5 var(--qml-font);color:var(--qml-text)}*{box-sizing:border-box}main{max-width:48rem;margin:auto;padding:1.5rem;background:var(--qml-bg)}h1{font-size:1.35rem;overflow-wrap:break-word}fieldset{border:0;padding:0;margin:1rem 0}legend{font-weight:600}label{display:block;margin:.75rem 0}input,textarea,select,button{font:inherit}input:not([type=radio]):not([type=checkbox]),textarea,select{display:block;width:100%;padding:.55rem;border:1px solid #536a70;border-radius:.25rem}textarea{min-height:8rem}button{min-height:44px;padding:.6rem 1rem;margin:.5rem .5rem .5rem 0;border:1px solid var(--qml-accent);background:var(--qml-accent);color:#fff;border-radius:.25rem;cursor:pointer}button:disabled{opacity:.55;cursor:wait}:focus-visible{outline:3px solid #b45309;outline-offset:3px}progress{width:100%;accent-color:var(--qml-accent)}img{max-width:100%;height:auto} .notice{min-height:1.5em}pre{white-space:pre-wrap;overflow-wrap:anywhere}`;
    style.textContent += `.notice:not(:empty){border-block:1px solid var(--qml-accent);padding:.75rem 0}.notice p{margin:.25rem 0}.scale-options{display:flex;flex-wrap:nowrap;overflow-x:auto;gap:.5rem}.scale-options label{display:flex;align-items:center;gap:.25rem;margin:0;min-height:44px}.scale-ends{display:flex;justify-content:space-between;gap:1rem}.outcome{font-weight:600}.results li{margin-block:1.5rem}.results h3{margin-bottom:.25rem}`;
    style.textContent += `:host([theme="high-contrast"]){--qml-accent:#003b50;--qml-text:#000;--qml-bg:#fff}:host([theme="high-contrast"]) input,:host([theme="high-contrast"]) textarea,:host([theme="high-contrast"]) select{color:#000;background:#fff;border-color:#000}@media (prefers-contrast:more){:host{--qml-accent:#003b50;--qml-text:#000;--qml-bg:#fff}input,textarea,select{color:#000;background:#fff;border-color:#000}}@media (forced-colors:active){button{forced-color-adjust:auto;border:1px solid ButtonText}:focus-visible{outline-color:Highlight}}`;
    const main = this.element('main');
    if (message) main.append(this.element('p', message));
    this.root.append(style, main);
    return main;
  }
  private field(
    parent: HTMLElement,
    label: string,
    tag: 'input' | 'textarea' | 'select' = 'input',
  ) {
    const wrapper = this.element('label', label);
    const input = this.element(tag);
    wrapper.append(input);
    parent.append(wrapper);
    return input;
  }
  private async show(feedback: { lines: string[]; hintIndex?: number } = { lines: [] }) {
    if (!this.view) return;
    if (this.view.status !== 'active') {
      await this.complete(feedback);
      return;
    }
    const v = this.view,
      q = v.question;
    if (!q) {
      this.shell(this.t.error);
      return;
    }
    if (q.id != null) this.questions.set(String(q.id), q);
    const main = this.shell();
    if (v.proctoring?.recordEvents)
      main.append(this.element('p', 'Activity is recorded during this session.'));
    if (v.progress?.total !== undefined && v.progress.total > 0) {
      const progress = this.element('progress');
      progress.max = v.progress.total;
      progress.value = v.progress.answered;
      progress.setAttribute('aria-label', `${v.progress.answered} / ${v.progress.total}`);
      main.append(progress);
    }
    if (v.expiresAt) {
      const clock = this.element('p');
      main.append(clock);
      const tick = () => {
        const seconds = Math.max(0, Math.ceil((Date.parse(v.expiresAt!) - Date.now()) / 1000));
        clock.textContent = `${this.t.time}: ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
      };
      tick();
      this.timer = window.setInterval(tick, 1000);
    }
    const heading = this.element('h1', q.text);
    heading.tabIndex = -1;
    main.append(heading);
    const notice = this.element('div');
    notice.className = 'notice';
    notice.setAttribute('aria-live', 'polite');
    feedback.lines.forEach((line) => notice.append(this.element('p', line)));
    main.append(notice);
    if (q.multimedia) {
      const img = this.element('img');
      img.src = q.multimedia;
      img.alt = q.text;
      main.append(img);
    }
    const form = this.element('form');
    const fields = this.element('fieldset');
    fields.append(this.element('legend', this.t.input));
    form.append(fields);
    main.append(form);
    let uploading: Promise<void> = Promise.resolve();
    const draft = v.draft?.userAnswer;
    let value: () => unknown;
    if (q.type === 'Statement') {
      value = () => null;
    } else if (q.type === 'Slider') {
      const el = this.field(fields, this.t.input) as HTMLInputElement;
      el.type = 'range';
      el.min = String(q.range.min);
      el.max = String(q.range.max);
      el.step = String(q.range.step ?? 'any');
      const midpoint = (q.range.min + q.range.max) / 2;
      const step = q.range.step;
      const initial = step
        ? q.range.min +
          Math.min(
            Math.round((midpoint - q.range.min) / step),
            Math.floor((q.range.max - q.range.min) / step),
          ) *
            step
        : midpoint;
      el.value = String(draft ?? initial);
      const output = this.element('output', draft != null ? el.value : this.t.unanswered);
      el.addEventListener('input', () => {
        output.value = el.value;
      });
      fields.append(output);
      const ends = this.element('div');
      ends.className = 'scale-ends';
      ends.append(
        this.element('span', q.range.minLabel ?? el.min),
        this.element('span', q.range.maxLabel ?? el.max),
      );
      fields.append(ends);
      value = () => Number(el.value);
    } else if (q.type === 'NPS' || q.type === 'Rating') {
      const range = q.range;
      const options = this.element('div');
      options.className = 'scale-options';
      const controls: HTMLInputElement[] = [];
      for (let n = range.min; n <= range.max; n += range.step ?? 1) {
        const label = this.element('label');
        const input = this.element('input');
        input.type = 'radio';
        input.name = 'scale';
        input.value = String(n);
        input.checked = draft === n;
        label.append(input, document.createTextNode(String(n)));
        options.append(label);
        controls.push(input);
      }
      fields.append(options);
      if (q.type === 'NPS' || range.minLabel || range.maxLabel) {
        const ends = this.element('div');
        ends.className = 'scale-ends';
        ends.append(
          this.element('span', range.minLabel ?? this.t.notLikely),
          this.element('span', range.maxLabel ?? this.t.veryLikely),
        );
        fields.append(ends);
      }
      value = () => {
        const selected = controls.find((input) => input.checked);
        return selected ? Number(selected.value) : undefined;
      };
    } else if (q.type === 'Ranking') {
      const items: any[] = q.items;
      const selects = items.map((item, index) => {
        const select = this.field(
          fields,
          `${this.t.rank} ${index + 1}`,
          'select',
        ) as HTMLSelectElement;
        items.forEach((option) => {
          const o = this.element('option', option.text);
          o.value = option.id;
          select.append(o);
        });
        select.value = Array.isArray(draft) ? draft[index] : item.id;
        return select;
      });
      value = () => selects.map((s) => s.value);
    } else if (q.options) {
      const selected = Array.isArray(draft) ? draft : [draft];
      const controls = q.options.map((option: any) => {
        const label = this.element('label');
        const input = this.element('input');
        input.type = q.multiple ? 'checkbox' : 'radio';
        input.name = 'choice';
        input.value = option.id;
        input.checked = selected.includes(option.id);
        label.append(input, document.createTextNode(` ${option.text}`));
        if (option.media) {
          const img = this.element('img');
          img.src = option.media;
          img.alt = option.text;
          label.append(img);
        }
        fields.append(label);
        return input;
      });
      value = () =>
        q.multiple
          ? controls
              .filter((c: HTMLInputElement) => c.checked)
              .map((c: HTMLInputElement) => c.value)
          : controls.find((c: HTMLInputElement) => c.checked)?.value;
    } else if (q.rows || q.targets) {
      const left = q.rows || q.items,
        right = q.columns || q.targets;
      const selects = left.map((item: string) => {
        const s = this.field(fields, item, 'select') as HTMLSelectElement;
        const empty = this.element('option', this.t.select);
        empty.value = '';
        s.append(empty);
        right.forEach((target: string) => {
          const o = this.element('option', target);
          o.value = target;
          s.append(o);
        });
        s.value = draft?.[item] || '';
        return [item, s] as const;
      });
      value = () =>
        Object.fromEntries(
          selects
            .filter(([, s]: [string, HTMLSelectElement]) => s.value)
            .map(([item, s]: [string, HTMLSelectElement]) => [item, s.value]),
        );
    } else if (q.blanks) {
      const inputs = Array.from({ length: q.blanks }, (_, i) => {
        const el = this.field(fields, `${this.t.input} ${i + 1}`) as HTMLInputElement;
        el.value = draft?.[i] || '';
        return el;
      });
      value = () => inputs.map((i) => i.value);
    } else if (q.type === 'Hotspot') {
      const x = this.field(fields, this.t.x) as HTMLInputElement,
        y = this.field(fields, this.t.y) as HTMLInputElement;
      x.type = y.type = 'number';
      x.value = draft?.x ?? '';
      y.value = draft?.y ?? '';
      value = () => ({ x: Number(x.value), y: Number(y.value) });
      const img = main.querySelector('img');
      if (img)
        img.addEventListener('click', (event) => {
          const box = img.getBoundingClientRect();
          x.value = String(Math.round(((event.clientX - box.left) * img.naturalWidth) / box.width));
          y.value = String(
            Math.round(((event.clientY - box.top) * img.naturalHeight) / box.height),
          );
          form.dispatchEvent(new Event('input'));
        });
    } else if (q.type === 'Media-Response' || q.type === 'File-Upload') {
      const input = this.field(fields, 'Choose a file') as HTMLInputElement;
      input.type = 'file';
      if (q.accept) input.accept = Array.isArray(q.accept) ? q.accept.join(',') : q.accept;
      const progress = this.element('progress');
      progress.max = 1;
      progress.value = 0;
      progress.setAttribute('aria-label', 'Upload progress');
      fields.append(progress);
      let uploaded = draft;
      const send = (file: File) => {
        uploaded = undefined;
        progress.value = 0;
        uploading = this.upload(file, progress, q.id)
          .then((result) => {
            uploaded = result;
            notice.textContent = 'Upload complete.';
          })
          .catch((error) => {
            notice.textContent = (error as Error).message || this.t.error;
          });
      };
      input.addEventListener('change', () => {
        if (input.files?.[0]) send(input.files[0]);
      });
      if (
        q.type === 'Media-Response' &&
        navigator.mediaDevices?.getUserMedia &&
        window.MediaRecorder
      ) {
        const record = this.element('button', 'Start recording');
        record.type = 'button';
        let recorder: MediaRecorder | undefined;
        record.onclick = async () => {
          if (recorder?.state === 'recording') {
            recorder.stop();
            record.disabled = true;
            return;
          }
          try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            recorder = new MediaRecorder(stream);
            const chunks: Blob[] = [];
            recorder.ondataavailable = (event) => chunks.push(event.data);
            recorder.onstop = () => {
              stream.getTracks().forEach((track) => track.stop());
              const mime = recorder?.mimeType || 'audio/webm';
              send(new File(chunks, 'recording.webm', { type: mime }));
              record.disabled = false;
              record.textContent = 'Start recording';
            };
            recorder.start();
            record.textContent = 'Stop recording';
          } catch {
            notice.textContent = 'Unable to record audio. Check microphone permissions.';
          }
        };
        fields.append(record);
      }
      const transcript =
        q.type === 'Media-Response'
          ? (this.field(fields, this.t.transcript, 'textarea') as HTMLTextAreaElement)
          : undefined;
      if (transcript) transcript.value = draft?.transcript || '';
      value = () =>
        uploaded &&
        (q.type === 'Media-Response'
          ? {
              url: uploaded.url,
              mimeType: uploaded.type || uploaded.mimeType,
              ...(transcript?.value && { transcript: transcript.value }),
            }
          : uploaded);
    } else {
      const area = q.type === 'Free-Text' || q.type === 'Code';
      const el = this.field(
        fields,
        q.type === 'File-Upload' ? this.t.url : this.t.input,
        area ? 'textarea' : 'input',
      ) as HTMLInputElement | HTMLTextAreaElement;
      if (el instanceof HTMLInputElement) {
        el.type =
          (
            {
              Date: 'date',
              Email: 'email',
              Numeric: 'number',
              Rating: 'number',
              NPS: 'number',
              Slider: 'number',
              'Semantic-Differential': 'number',
              'File-Upload': 'url',
            } as Record<string, string>
          )[q.type] || 'text';
        if (q.range) {
          el.min = q.range.min;
          el.max = q.range.max;
          el.step = q.range.step || 'any';
        }
      }
      el.value = draft ?? q.starter ?? '';
      value = () =>
        el instanceof HTMLInputElement && el.type === 'number'
          ? el.value === ''
            ? undefined
            : Number(el.value)
          : el.value;
      if (q.range?.minLabel || q.range?.maxLabel)
        fields.append(
          this.element('p', [q.range.minLabel, q.range.maxLabel].filter(Boolean).join(' – ')),
        );
      if (q.language) fields.append(this.element('p', q.language));
      if (q.tests?.length) fields.append(this.element('pre', JSON.stringify(q.tests, null, 2)));
    }
    if (q.hints?.some((h: any) => h.text))
      q.hints
        .filter((h: any) => h.text && h.index !== feedback.hintIndex)
        .forEach((h: any) => fields.append(this.element('p', `${this.t.hintLabel}: ${h.text}`)));
    if (q.hints?.some((h: any) => !h.text)) {
      const button = this.element('button', this.t.hint);
      button.type = 'button';
      button.onclick = async () => {
        if (this.busy) return;
        this.busy = true;
        button.disabled = true;
        try {
          await this.saving;
          const hint = this.offline
            ? revealHint(
                this.engine,
                this.offline.state,
                this.offline.question(currentQuestion(this.offline.state)!),
              )
            : await this.request(`/sessions/${v.id}/hint`, 'POST');
          notice.textContent = hint.text;
          const next = q.hints.find((h: any) => h.index === hint.index);
          if (next) next.text = hint.text;
          if (!q.hints.some((h: any) => !h.text)) button.remove();
        } catch (error) {
          notice.textContent = (error as Error).message;
        } finally {
          this.busy = false;
          button.disabled = false;
        }
      };
      form.append(button);
    }
    const submit = this.element('button', q.type === 'Statement' ? this.t.next : this.t.answer);
    submit.type = 'submit';
    form.append(submit);
    form.addEventListener('input', () => {
      if (this.offline) return;
      clearTimeout(this.draftTimer);
      const data = value();
      this.draftTimer = window.setTimeout(() => {
        this.saving = this.saving
          .then(() => this.request(`/sessions/${v.id}/draft`, 'PUT', { userAnswer: data }))
          .catch((error) => {
            notice.textContent = (error as Error).message;
          });
      }, 1000);
    });
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (this.busy) return;
      this.busy = true;
      submit.disabled = true;
      clearTimeout(this.draftTimer);
      try {
        await uploading;
        if (q.type === 'Media-Response' || q.type === 'File-Upload') {
          if (!value()) throw new Error('Choose a file and wait for the upload to finish.');
        }
        await this.flushEvents();
        await this.saving;
        const raw = value();
        let result: any;
        if (this.offline) {
          const o = this.offline;
          const outcome = await answer(
            this.engine,
            o.state,
            o.question(currentQuestion(o.state)!),
            raw,
          );
          result = { ...outcome, session: this.localView() };
        } else
          result = await this.request(`/sessions/${v.id}/answer`, 'POST', {
            userAnswer: raw,
            step: v.step,
            attempt: v.attempt,
          });
        this.emit('qml-answer', result);
        this.view = result.session;
        const grade = result.result;
        const hint = result.hint || grade?.hint;
        const lines: string[] = [];
        if (result.retry) {
          if (grade?.outcome) lines.push(this.outcome(grade));
          if (this.customFeedback(grade)) lines.push(this.customFeedback(grade));
          lines.push(this.t.retry);
          if (hint?.text) lines.push(`${this.t.hintLabel}: ${hint.text}`);
        } else if (grade?.outcome !== 'recorded' && (grade?.feedback || grade?.outcome)) {
          lines.push(
            `${this.t.previous}: ${this.outcome(grade)}${this.customFeedback(grade) ? ` — ${this.customFeedback(grade)}` : ''}`,
          );
        }
        await this.show({ lines, hintIndex: result.retry ? hint?.index : undefined });
      } catch (error) {
        notice.textContent = (error as Error).message || this.t.error;
      } finally {
        this.busy = false;
        submit.disabled = false;
      }
    };
    heading.focus();
  }
  private async complete(feedback: { lines: string[]; hintIndex?: number } = { lines: [] }) {
    await this.flushEvents();
    this.stopRecording();
    let results: any;
    if (this.offline) {
      const { state, doc } = this.offline;
      results = {
        status: state.status,
        questionnaireName: doc.questionnaire.name,
        totalScore: state.totalScore,
        maxScore: state.maxScore,
        percentage: state.maxScore
          ? Math.round((state.totalScore / state.maxScore) * 10000) / 100
          : 0,
        passed: passed(state, {
          passPercentage: doc.questionnaire.passPercentage as number,
          passPoints: doc.questionnaire.passPoints as number,
        }),
        pendingReview: state.pendingReview,
        questionsAnswered: state.steps.length,
        totalQuestions: state.steps.length,
        results: state.steps.map((step) => ({
          questionId: step.questionId,
          questionText: this.offline!.question(step.questionId).content.text,
          validationResult: step.result,
        })),
      };
    } else results = await this.request(`/sessions/${this.view!.id}/results`);
    const main = this.shell();
    const heading = this.element('h1', this.t.done);
    heading.tabIndex = -1;
    main.append(heading);
    if (feedback.lines.length) {
      const notice = this.element('div');
      notice.className = 'notice';
      notice.setAttribute('aria-live', 'polite');
      feedback.lines.forEach((line) => notice.append(this.element('p', line)));
      main.append(notice);
    }
    if (results.totalScore !== undefined)
      main.append(
        this.element('p', `${this.t.score}: ${results.totalScore} / ${results.maxScore}`),
      );
    if (results.percentage != null) main.append(this.element('p', `${results.percentage}%`));
    if (results.passed != null)
      main.append(
        this.element(
          'p',
          `${results.passed ? this.t.passed : this.t.failed}${results.message ? `: ${results.message}` : ''}`,
        ),
      );
    if (results.pendingReview > 0) main.append(this.element('p', this.t.pending));
    if (results.results?.length) {
      main.append(this.element('h2', this.t.results));
      const list = this.element('ol');
      list.className = 'results';
      for (const entry of results.results) {
        const item = this.element('li');
        const grade = entry.validationResult;
        item.append(this.element('h3', entry.questionText ?? ''));
        if (grade?.outcome) {
          const outcome = this.element('span', this.outcome(grade));
          outcome.className = 'outcome';
          item.append(outcome);
        }
        if (this.customFeedback(grade)) item.append(this.element('p', this.customFeedback(grade)));
        if (grade?.score != null && grade?.maxScore != null)
          item.append(this.element('p', `${this.t.score}: ${grade.score} / ${grade.maxScore}`));
        if (entry.correctAnswer != null)
          item.append(
            this.element(
              'p',
              `${this.t.correctAnswer}: ${this.formatAnswer(entry.correctAnswer, this.questions.get(String(entry.questionId)))}`,
            ),
          );
        list.append(item);
      }
      main.append(list);
    }
    heading.focus();
    this.emit('qml-complete', results);
  }
}

if (!customElements.get('qml-player')) customElements.define('qml-player', QmlPlayer);
