import { Injectable, OnModuleInit } from '@nestjs/common';
import { QuestionnaireSessionService } from './answer/questionnaire-session.service';
import { MediaService } from './media/media.service';
import { PracticeService } from './practice/practice.service';
import { PrivacyService } from './privacy/privacy.service';
import { ReviewService } from './review/review.service';

/**
 * Registers every module's GDPR eraser (sessions last, since the others find rows through them)
 * and the per-session purgers retention runs before deleting old sessions.
 */
@Injectable()
export class ErasersRegistration implements OnModuleInit {
  constructor(
    private readonly privacy: PrivacyService,
    private readonly practice: PracticeService,
    private readonly review: ReviewService,
    private readonly media: MediaService,
    private readonly sessions: QuestionnaireSessionService,
  ) {}

  onModuleInit(): void {
    this.privacy.registerEraser('practice', (m, t, u) => this.practice.eraseUser(m, t, u));
    this.privacy.registerEraser('review', (m, t, u) => this.review.eraseUser(m, t, u));
    this.privacy.registerEraser('media', (m, t, u) => this.media.eraseUser(m, t, u));
    this.privacy.registerEraser('sessions', (m, t, u) => this.sessions.eraseUser(m, t, u));
    this.privacy.registerSessionPurger('review', (m, t, ids) =>
      this.review.purgeSessions(m, t, ids),
    );
    this.privacy.registerSessionPurger('media', (m, t, ids) => this.media.purgeSessions(m, t, ids));
    this.privacy.registerSessionPurger('sessions', (m, t, ids) =>
      this.sessions.purgeSessions(m, t, ids),
    );
  }
}
