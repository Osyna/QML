import {
  BeforeInsert,
  BeforeUpdate,
  Column,
  Index,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { CheckConfig, Difficulty, QuestionContent, QuestionDefinition } from '../../core';
import { TenantScoped } from '../../common/tenant-scoped';
import { contentHash, searchText } from '../../bank/content';

@Entity()
@Index(['tenantId', 'category'])
@Index(['tenantId', 'type'])
@Index(['tenantId', 'contentHash'])
@Index(['tenantId', 'status'])
export class Question extends TenantScoped implements QuestionDefinition {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar' })
  type: string;

  @Column({ nullable: true })
  minChar?: number;

  @Column({ nullable: true })
  maxChar?: number;

  @Column({ type: 'json', nullable: true })
  check?: CheckConfig;

  @Column({ type: 'real', nullable: true })
  points?: number;

  @Column({ nullable: true, default: false })
  autoHints?: boolean;

  @Column({ type: 'varchar', nullable: true })
  difficulty?: Difficulty;

  @Column({ nullable: true })
  category?: string;

  @Column({ type: 'varchar', default: 'approved' })
  status: 'draft' | 'in-review' | 'approved' | 'retired';

  @Column({ type: 'json', nullable: true })
  tags?: string[];

  @Column({ type: 'varchar', length: 64, nullable: true })
  contentHash?: string;

  @Column({ type: 'text', default: '' })
  searchText: string;

  @Column({ type: 'json', nullable: true })
  irt?: { a?: number; b: number; c?: number };

  @Column({ nullable: true })
  timeLimit?: number;

  @Column({ nullable: true })
  version?: string;

  @Column({ type: 'json' })
  content: QuestionContent;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @BeforeInsert()
  @BeforeUpdate()
  indexContent(): void {
    this.contentHash = contentHash(this);
    this.searchText = searchText(this);
  }
}
