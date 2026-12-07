/** Lets delivery code ask whether a questionnaire's answers must go through moderation. */
export const MODERATION_GATE = Symbol('MODERATION_GATE');

export interface ModerationGate {
  isModerated(questionnaireId: number): Promise<boolean>;
}
