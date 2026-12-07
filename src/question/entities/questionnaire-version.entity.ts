import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { QmlDocument } from '../../core';
import { TenantScoped } from '../../common/tenant-scoped';

/**
 * Immutable snapshot (questions, pools and flow) of a questionnaire. Sessions run on a
 * snapshot, so editing questions never changes how an in-progress session is graded.
 */
@Entity()
@Index(['questionnaireId', 'version'], { unique: true })
export class QuestionnaireVersion extends TenantScoped {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  questionnaireId: number;

  @Column()
  version: number;

  /** SHA-256 of the document: an unchanged questionnaire reuses its latest version. */
  @Column({ type: 'varchar', length: 64 })
  hash: string;

  @Column({ type: 'json' })
  document: QmlDocument;

  @CreateDateColumn()
  createdAt: Date;
}
