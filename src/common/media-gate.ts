/** Lets delivery code verify that media referenced by an answer belongs to the answering session. */
export const MEDIA_GATE = Symbol('MEDIA_GATE');

export interface MediaGate {
  /**
   * Throws QmlError INVALID_RESPONSE when a response references one of our media objects
   * (`${PUBLIC_URL}/media/<id>`) that is not an uploaded object of `sessionId`
   * (undefined: sessionless objects only). External URLs are left to the question type.
   */
  assertOwned(response: unknown, sessionId: number | undefined): Promise<void>;
}
